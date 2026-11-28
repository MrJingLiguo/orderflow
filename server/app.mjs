import express from "express";
import { Store, createRecorder } from "./store.mjs";
import { ClawBotClient } from "./clawbot.mjs";
import { attemptWxPusher } from "./senders.mjs";
import { buildDigestMessage } from "./reminders.mjs";
import { readEmailConfig } from "./smtp.mjs";
import { mkdirSync, writeFileSync, unlinkSync, existsSync, readFileSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { randomBytes } from "node:crypto";
import { installAuth } from "./auth.mjs";


export function createApp({ store, recorder = createRecorder(), deliver = null, fetchImpl = globalThis.fetch, auth = true } = {}) {
  store ??= new Store(new URL("../../data", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  const send = deliver ?? ((message, settings) => attemptWxPusher(message, settings.webhookUrl, recorder, fetchImpl));

  /** 渠道 id -> 运行时 ClawBot 客户端（由 index.mjs 注入/共享）。 */
  const clawbots = new Map();
  /** 收到用户消息：立刻用新鲜 context_token 回复当前所有未完成待办。 */
  const handleInbound = (channel, from, text) => {
    recorder.record("inbound", { channelId: channel.id, from, text: text.slice(0, 100) });
    const pending = store
      .listProjects()
      .filter((p) => p.status === "open")
      .map((p) => ({ name: p.name, open: store.listTasks().filter((t) => t.projectId === p.id && !t.done) }));
    const openCount = pending.reduce((n, p) => n + p.open.length, 0);
    const client = clawbots.get(channel.id);
    if (!client) return;
    const reply =
      openCount === 0
        ? "【订单跟进】当前没有未完成的待办，全部处理完啦。"
        : buildDigestMessage(pending, { title: "你的待催办" });
    // 微信机器人对话：你发任意消息，机器人马上回当前待办清单
    setTimeout(() => {
      client.sendText(from, reply).then((r) => {
        recorder.record("inbound_reply", { channelId: channel.id, ok: r.ok, detail: r.detail.slice(0, 150) });
      });
    }, 300);
  };

  const getClawbot = (channel) => {
    let client = clawbots.get(channel.id);
    if (!client) {
      client = new ClawBotClient({
        id: channel.id,
        baseUrl: channel.baseUrl,
        botToken: channel.botToken,
        users: channel.users,
        onState: (snap) => store.syncChannelState(snap),
        onEvent: (e) => recorder.record("clawbot", e),
        onInbound: (from, text) => handleInbound(channel, from, text),
      });
      if (client.loggedIn) client.startPolling().catch(() => {});
      clawbots.set(channel.id, client);
    }
    return client;
  };

  /** 服务启动时恢复所有已连接 ClawBot 渠道的长轮询（保证上下文 token 一直新鲜）。 */
  const ensureClients = () => {
    for (const ch of store.listChannels()) {
      if (ch.type === "clawbot" && ch.botToken) getClawbot(ch);
    }
  };
  const app = express();
  app.__getClawbot = getClawbot;
  app.use(express.json({ limit: "1mb" }));

  // CORS：安卓/移动客户端从本地资源（tauri://）访问服务端 API，需放行凭据
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Vary", "Origin");
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
        return res.status(204).end();
      }
    }
    next();
  });

  // 访问密码：放在所有 API 路由之前（登录接口本身在白名单内）
  if (auth) {
    installAuth(app, { configDir: join(store.dataDir, "..", "config") });
  }

  const wrap = (fn) => (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

  // ---- 待办图片附件 ----
  const uploadsDir = process.env.ORDERFLOW_UPLOADS_DIR
    ? dirname(process.env.ORDERFLOW_UPLOADS_DIR)
    : join(store.dataDir, "uploads");
  const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" };

  app.post(
    "/api/tasks/:id/image",
    express.raw({ type: "*/*", limit: "8mb" }),
    wrap((req, res) => {
      const task = store.getTask(req.params.id);
      if (!task) return res.status(404).json({ error: "待办不存在" });
      const buf = req.body;
      if (!buf || buf.length === 0) return res.status(400).json({ error: "图片内容为空" });
      if (buf.length > 8 * 1024 * 1024) return res.status(400).json({ error: "图片不能超过 8MB" });
      if ((task.images?.length ?? 0) >= 9) return res.status(400).json({ error: "每条待办最多 9 张图片" });
      // 简单内容嗅探，防伪造扩展名
      const isPng = buf[0] === 0x89 && buf[1] === 0x50;
      const isJpg = buf[0] === 0xff && buf[1] === 0xd8;
      const isGif = buf[0] === 0x47 && buf[1] === 0x49;
      const isWebp = buf.slice(8, 12).toString("ascii") === "WEBP";
      if (!isPng && !isJpg && !isGif && !isWebp) {
        return res.status(400).json({ error: "仅支持 jpg / png / webp / gif 图片" });
      }
      const ext = isPng ? ".png" : isJpg ? ".jpg" : isGif ? ".gif" : ".webp";
      mkdirSync(uploadsDir, { recursive: true });
      const name = `${task.id}-${Date.now()}-${randomBytes(4).toString("hex")}${ext}`;
      writeFileSync(join(uploadsDir, name), buf);
      const images = [...(task.images ?? []), name];
      store.updateTask(task.id, { images });
      res.json({ ok: true, image: name, images });
    })
  );

  /** 删除指定图片（?name=xxx）；不带 name 清空全部。 */
  app.delete(
    "/api/tasks/:id/image",
    wrap((req, res) => {
      const task = store.getTask(req.params.id);
      if (!task) return res.status(404).json({ error: "待办不存在" });
      const name = req.query.name ? String(req.query.name) : "";
      const remove = (n) => {
        if (!n) return;
        const f = join(uploadsDir, n);
        if (existsSync(f)) {
          try {
            unlinkSync(f);
          } catch {}
        }
      };
      let images = task.images ?? [];
      if (name) {
        if (!images.includes(name)) return res.status(404).json({ error: "图片不存在" });
        remove(name);
        images = images.filter((n) => n !== name);
      } else {
        images.forEach(remove);
        images = [];
      }
      store.updateTask(task.id, { images });
      res.json({ ok: true, images });
    })
  );

  app.get("/api/images/:name", (req, res) => {
    const name = req.params.name;
    // 防路径穿越：只允许纯文件名
    if (!/^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp|gif)$/.test(name)) {
      return res.status(400).json({ error: "非法文件名" });
    }
    const f = join(uploadsDir, name);
    if (!existsSync(f)) return res.status(404).json({ error: "图片不存在" });
    res.set("Content-Type", MIME[extname(name).toLowerCase()] ?? "application/octet-stream");
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    res.end(readFileSync(f));
  });
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // ---- projects ----

  app.get("/api/projects", (req, res) => {
    const status = req.query.status;
    const projects = store.listProjects();
    res.json(status === "open" || status === "completed" ? projects.filter((p) => p.status === status) : projects);
  });

  app.post(
    "/api/projects",
    wrap((req, res) => {
      const project = store.createProject(req.body ?? {});
      recorder.record("project_created", { id: project.id });
      res.status(201).json(project);
    })
  );

  app.patch(
    "/api/projects/:id",
    wrap((req, res) => {
      const project = store.updateProject(req.params.id, req.body ?? {});
      if (!project) return res.status(404).json({ error: "项目不存在" });
      res.json(project);
    })
  );

  app.delete("/api/projects/:id", (req, res) => {
    if (!store.deleteProject(req.params.id)) return res.status(404).json({ error: "项目不存在" });
    res.status(204).end();
  });

  // ---- tasks ----

  app.get("/api/tasks", (req, res) => {
    let tasks = store.listTasks();
    const { projectId, done } = req.query;
    if (projectId) tasks = tasks.filter((t) => t.projectId === projectId);
    if (done === "true" || done === "false") tasks = tasks.filter((t) => t.done === (done === "true"));
    res.json(tasks);
  });

  app.post(
    "/api/tasks",
    wrap((req, res) => {
      const task = store.createTask(req.body ?? {});
      res.status(201).json(task);
    })
  );

  app.patch(
    "/api/tasks/:id",
    wrap((req, res) => {
      const task = store.updateTask(req.params.id, req.body ?? {});
      if (!task) return res.status(404).json({ error: "待办不存在" });
      res.json(task);
    })
  );

  app.delete("/api/tasks/:id", (req, res) => {
    const task = store.getTask(req.params.id);
    if (task?.image) {
      const f = join(uploadsDir, task.image);
      if (existsSync(f)) {
        try {
          unlinkSync(f);
        } catch {}
      }
    }
    if (!store.deleteTask(req.params.id)) return res.status(404).json({ error: "待办不存在" });
    res.status(204).end();
  });

  // ---- 兼容旧接口：单条待办提醒 ----

  app.get("/api/schedules", (req, res) => res.json(store.listSchedules()));

  app.put(
    "/api/tasks/:id/schedule",
    wrap((req, res) => {
      const schedule = store.upsertSchedule({ taskId: req.params.id, ...(req.body ?? {}) });
      res.json(schedule);
    })
  );

  app.delete("/api/schedules/:id", (req, res) => {
    if (!store.deleteSchedule(req.params.id)) return res.status(404).json({ error: "提醒不存在" });
    res.status(204).end();
  });

  // ---- 渠道（微信账号：ClawBot 扫码 / Webhook） ----

  app.get("/api/channels", (req, res) => {
    // 不回传 botToken 明文
    res.json(
      store.listChannels().map((c) => ({
        ...c,
        botToken: c.botToken ? "已保存" : "",
        users: Object.fromEntries(Object.entries(c.users).map(([k, v]) => [k, { name: v.name, lastAt: v.lastAt }])),
      }))
    );
  });

  app.post("/api/channels", (req, res) => {
    const channel = store.createChannel(req.body ?? {});
    getClawbot(channel);
    res.status(201).json({ ...channel, botToken: channel.botToken ? "已保存" : "" });
  });

  app.patch("/api/channels/:id", (req, res) => {
    const channel = store.updateChannel(req.params.id, req.body ?? {});
    if (!channel) return res.status(404).json({ error: "渠道不存在" });
    res.json({ ...channel, botToken: channel.botToken ? "已保存" : "" });
  });

  app.delete("/api/channels/:id", (req, res) => {
    const client = clawbots.get(req.params.id);
    client?.stopPolling();
    clawbots.delete(req.params.id);
    if (!store.deleteChannel(req.params.id)) return res.status(404).json({ error: "渠道不存在" });
    res.status(204).end();
  });

  /** 开始扫码登录：返回二维码（data URL）。 */
  app.post(
    "/api/channels/:id/login",
    wrap(async (req, res) => {
      const channel = store.getChannel(req.params.id);
      if (!channel) return res.status(404).json({ error: "渠道不存在" });
      const client = getClawbot(channel);
      const login = await client.startLogin();
      res.json({ qrcode: login.qrcode, imgBase64: login.imgBase64, status: login.status });
    })
  );

  /** 查询扫码状态；确认后自动保存 bot_token 并开始收消息。 */
  app.get(
    "/api/channels/:id/login-status",
    wrap(async (req, res) => {
      const channel = store.getChannel(req.params.id);
      if (!channel) return res.status(404).json({ error: "渠道不存在" });
      const client = clawbots.get(channel.id);
      if (!client?.login) return res.json({ status: "idle" });
      const { status } = await client.checkLogin();
      res.json({ status, loggedIn: client.loggedIn });
    })
  );

  app.post("/api/channels/:id/logout", (req, res) => {
    const channel = store.getChannel(req.params.id);
    if (!channel) return res.status(404).json({ error: "渠道不存在" });
    clawbots.get(channel.id)?.logout();
    res.json({ ok: true });
  });

  /** 给该渠道联系人发测试消息。 */
  app.post(
    "/api/channels/:id/test",
    wrap(async (req, res) => {
      const channel = store.getChannel(req.params.id);
      if (!channel) return res.status(404).json({ error: "渠道不存在" });
      if (channel.type === "webhook") {
        const r = await attemptWxPusher("【订单跟进】测试消息：机器人连接正常。", channel.webhookUrl, recorder, fetchImpl);
        return res.status(r.ok ? 200 : 502).json(r);
      }
      const client = getClawbot(channel);
      const r = await client.broadcast("【订单跟进】测试消息：机器人连接正常。");
      res.status(r.ok ? 200 : 502).json(r);
    })
  );

  app.get(
    "/api/channels/:id/contacts",
    wrap((req, res) => {
      const channel = store.getChannel(req.params.id);
      if (!channel) return res.status(404).json({ error: "渠道不存在" });
      const client = clawbots.get(channel.id);
      res.json(client?.users ?? channel.users ?? {});
    })
  );

  // ---- settings / 摘要 ----

  app.get("/api/settings", (req, res) => {
    const settings = store.getSettings();
    res.json({ ...settings, emailConfigured: readEmailConfig() !== null });
  });

  app.patch("/api/settings", (req, res) => {
    const settings = store.updateSettings(req.body ?? {});
    res.json({ ...settings, emailConfigured: readEmailConfig() !== null });
  });

  /** 立即发送一次所有待办汇总（不改每天一次的标记，只做真实投递）。 */
  app.post(
    "/api/test-notify",
    wrap(async (req, res) => {
      const settings = store.getSettings();
      const { dispatch } = await import("./reminders.mjs");
      const pending = store
        .listProjects()
        .filter((p) => p.status === "open")
        .map((p) => ({ name: p.name, open: store.listTasks().filter((t) => t.projectId === p.id && !t.done) }));
      const pendingCount = pending.reduce((n, p) => n + p.open.length, 0);
      if (pendingCount === 0) {
        return res.json({
          ok: false,
          detail: "当前没有未完成的待办，微信不会发送。请先在页面添加一条待办再测试。",
          message: "",
          results: [],
        });
      }
      const message = buildDigestMessage(pending);
      const channels = store
        .listChannels()
        .filter((c) => c.enabled)
        .map((c) =>
          c.type === "webhook"
            ? c
            : { ...c, deliver: async (msg) => getClawbot(c).broadcast(msg) }
        );
      const withEmail = req.body?.email === true && settings.emailEnabled && readEmailConfig() !== null;
      const results = await dispatch(message, {
        channels,
        email: withEmail ? { subject: "订单跟进 · 待办汇总", text: message } : null,
        recorder,
      });
      const okCount = results.filter((r) => r.ok).length;
      res.json({
        ok: okCount > 0,
        message,
        results,
        detail:
          results.length === 0
            ? "没有已启用的渠道：请先添加并连接微信账号"
            : results.map((r) => `${r.name}: ${r.ok ? "已发送" : r.detail}`).join("；"),
      });
    })
  );

  app.get("/api/events", (req, res) => {
    res.json({ records: recorder.records.slice(-200) });
  });

  app.get("/api/health", (req, res) => {
    res.json({ ok: true });
  });

  // ---- 备份与恢复 ----

  /** 导出备份文件（data.json）。 */
  app.get("/api/backup", (req, res) => {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    res.set("Content-Disposition", `attachment; filename="orderflow-backup-${stamp}.json"`);
    res.json(store.snapshot());
  });

  /** 上传备份文件恢复数据。 */
  app.post("/api/backup/restore", (req, res) => {
    const summary = store.restore(req.body);
    recorder.record("backup_restored", summary);
    res.json({ ok: true, ...summary });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    recorder.record("request_error", { detail: err.message, status });
    res.status(status).json({ error: err.message });
  });

  app.store = store;
  app.recorder = recorder;
  app.ensureClients = ensureClients;
  return app;
}
