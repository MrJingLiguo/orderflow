import express from "express";
import { createApp } from "./app.mjs";
import { Store } from "./store.mjs";
import { ReminderEngine } from "./reminders.mjs";
import { emailConfigured } from "./smtp.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const distDir = join(__dirname, "..", "dist");
const dataDir = process.env.ORDERFLOW_DATA_DIR ?? join(__dirname, "..", "data");
const port = Number(process.env.PORT ?? 8787);

const store = new Store(dataDir);
const app = createApp({ store });
app.ensureClients(); // 恢复所有已连接微信渠道的长轮询

// ClawBot 客户端桥接：engine 通过 app.__getClawbot(channelId) 拿到客户端发消息。
const engine = new ReminderEngine(store, {
  recorder: app.recorder,
  emailConfiguredFn: emailConfigured,
});
engine.clawbotSend = async (channelId, message) => {
  const getClawbot = app.__getClawbot;
  if (!getClawbot) return { ok: false, detail: "ClawBot 未初始化" };
  const channel = store.getChannel(channelId);
  if (!channel) return { ok: false, detail: "渠道不存在" };
  return getClawbot(channel).broadcast(message);
};
app.__engine = engine;
engine.start();

if (existsSync(distDir)) {
  // HTML 不缓存：客户端更新后立刻生效；assets 文件名带 hash 可长期缓存
  app.use(express.static(distDir, {
    setHeaders(res, path) {
      if (path.endsWith(".html")) res.setHeader("Cache-Control", "no-store");
    },
  }));
  app.get(/^\/(?!api\/).*/, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.sendFile(join(distDir, "index.html"));
  });
}

app.listen(port, () => { // 双栈监听（IPv4 + IPv6），localhost 与 127.0.0.1 都可连
  app.recorder.record("server_started", { port, dataDir });
  console.log(`订单跟进清单已启动: http://127.0.0.1:${port}`);
});

