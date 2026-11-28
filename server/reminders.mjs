// 提醒引擎：全局定时，把【所有未完成待办】汇总成一条消息，
// 发送到所有启用的微信渠道（ClawBot / Webhook），并按开关抄送 QQ 邮箱。
import { createRecorder } from "./store.mjs";
import { attemptWxPusher } from "./senders.mjs";
import { sendEmail } from "./smtp.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 汇总消息：按项目分组列出所有未完成待办。 */
export function buildDigestMessage(projects, { title = "今日待催办" } = {}) {
  const withOpen = projects.filter((p) => p.open.length > 0);
  if (withOpen.length === 0) {
    return `【订单跟进】${title}：没有未完成的待办，全部处理完啦。`;
  }
  const lines = [`【订单跟进】${title}（${withOpen.reduce((n, p) => n + p.open.length, 0)} 件）：`];
  for (const p of withOpen) {
    lines.push(`▸ ${p.name}`);
    for (const t of p.open) lines.push(`  ○ ${t.title}`);
  }
  return lines.join("\n");
}

/** 统一发送入口：分发到所有启用的渠道 + 邮件。 */
export async function dispatch(message, { channels = [], email = null, recorder, fetchImpl = globalThis.fetch } = {}) {
  const results = [];
  for (const ch of channels) {
    if (!ch.enabled) continue;
    if (ch.type === "webhook") {
      const r = await attemptWxPusher(message, ch.webhookUrl, recorder, fetchImpl);
      results.push({ channelId: ch.id, name: ch.name, ok: r.ok, detail: r.detail });
    } else if (ch.deliver) {
      const r = await ch.deliver(message);
      results.push({ channelId: ch.id, name: ch.name, ok: r.ok, detail: r.detail });
    }
  }
  if (email) {
    const r = await sendEmail({ subject: "订单跟进 · 待办汇总", text: message });
    results.push({ channelId: "email", name: "QQ 邮箱", ok: r.ok, detail: r.detail });
  }
  return results;
}

/**
 * 提醒引擎。settings.reminderTimes 到点发送所有未完成待办汇总；
 * settings.emailEnabled 且 email.json 已配置时同时抄送邮箱。
 */
export class ReminderEngine {
  constructor(store, deps = {}) {
    this.store = store;
    this.recorder = deps.recorder ?? createRecorder();
    this.now = deps.now ?? (() => new Date());
    this.dispatchFn = deps.dispatch ?? dispatch;
    this.emailConfiguredFn = deps.emailConfiguredFn ?? deps.emailConfigured ?? (() => false);
    this.emailSend = deps.emailSend ?? sendEmail;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.timer) return;
    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.tickOnce();
      } catch (err) {
        this.recorder.record("engine_error", { detail: String(err?.message ?? err) });
      } finally {
        this.running = false;
      }
    };
    this.timer = setInterval(tick, 30_000);
    setTimeout(tick, 1_000);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  clockKey(now = this.now()) {
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }

  dayKey(now = this.now()) {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  /** 汇总当前所有未完成待办。 */
  pendingByProject() {
    return this.store
      .listProjects()
      .filter((p) => p.status === "open")
      .map((p) => ({ name: p.name, open: this.store.listTasks().filter((t) => t.projectId === p.id && !t.done) }));
  }

  hasPending() {
    return this.pendingByProject().some((p) => p.open.length > 0);
  }

  /**
   * 检查并触发。kind: "digest"（微信）| "email"（邮件备份），测试用 sendNow 强制。
   * @returns {string[]} 发送成功的 kind 列表
   */
  async tickOnce({ force = false, kinds = ["digest", "email"] } = {}) {
    const settings = this.store.getSettings();
    const now = this.now();
    const day = this.dayKey(now);
    const clock = this.clockKey(now);
    const sent = [];

    const hasPending = this.hasPending();

    if (kinds.includes("digest")) {
      const due = force || (settings.reminderTimes.includes(clock) && !this.store.wasDigestSent(day, clock));
      if (due && hasPending) {
        const channels = this.store
          .listChannels()
          .filter((c) => c.enabled)
          .map((c) =>
            c.type === "webhook"
              ? c
              : { ...c, deliver: async (msg) => this.deliverClawbot(c.id, msg) }
          );
        const message = buildDigestMessage(this.pendingByProject());
        const results = await this.dispatchFn(message, { channels, recorder: this.recorder });
        const anyOk = results.some((r) => r.channelId !== "email" && r.ok);
        // 真实定时触发成功才标记“已发送”；force 手动测试永不标记
        if (anyOk && !force) {
          this.store.markDigestSent(day, "digest", clock);
          sent.push("digest");
        } else if (anyOk) {
          sent.push("digest");
        }
        this.recorder.record("digest_attempt", { results, force });
      }
    }

    if (kinds.includes("email")) {
      const times = settings.emailTimes.length ? settings.emailTimes : settings.reminderTimes;
      const due =
        force ||
        (settings.emailEnabled &&
          this.emailConfiguredFn() &&
          times.includes(clock) &&
          !this.store.wasDigestSent(day, `email:${clock}`, "email"));
      if (due && hasPending) {
        const message = buildDigestMessage(this.pendingByProject(), { title: "待办备份" });
        // 附上完整备份文件（JSON，可通过设置里的“从备份文件恢复”导入）
        const backup = JSON.stringify(this.store.snapshot());
        const r = await this.emailSend({
          subject: `订单跟进 · ${day} 待办备份`,
          text: `${message}\n\n（附件为完整数据备份，可在“设置 → 备份与恢复”导入恢复）`,
          attachment: {
            filename: `orderflow-backup-${day}.json`,
            base64: Buffer.from(backup, "utf8").toString("base64"),
          },
        });
        if (r.ok && !force) {
          this.store.markDigestSent(day, "email", `email:${clock}`);
          sent.push("email");
        } else if (r.ok) {
          sent.push("email");
        }
        this.recorder.record("email_attempt", { ok: r.ok, detail: r.detail });
      }
    }
    return sent;
  }

  /** 由外部注入 ClawBot 客户端发送。 */
  deliverClawbot(channelId, message) {
    return this.clawbotSend?.(channelId, message) ?? Promise.resolve({ ok: false, detail: "ClawBot 未连接" });
  }
}
