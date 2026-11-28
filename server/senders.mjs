// Webhook 类渠道（WxPusher / 企业微信群机器人）发送。
import { createRecorder } from "./store.mjs";

const WECHAT_TIMEOUT_MS = 8000;

export function formatTaskMessage(task, project) {
  const projectName = project ? project.name : "未知项目";
  return `【订单跟进】${projectName} · ${task.title}`;
}

export async function attemptWxPusher(message, webhookUrl, recorder = createRecorder(), fetchImpl = globalThis.fetch) {
  if (!webhookUrl) {
    recorder.record("notify_skipped", { reason: "未配置 Webhook" });
    return { ok: false, detail: "未配置 Webhook" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WECHAT_TIMEOUT_MS);
  try {
    const res = await fetchImpl(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        appToken: "",
        content: message,
        contentType: 1,
        summary: message.slice(0, 99),
        uids: [],
        url: "",
      }),
      signal: controller.signal,
    });
    const text = await res.text().catch(() => "");
    const ok = res.ok;
    recorder.record(ok ? "notify_sent" : "notify_failed", { status: res.status, detail: text.slice(0, 300) });
    return { ok, detail: `HTTP ${res.status} ${text.slice(0, 120)}` };
  } catch (err) {
    recorder.record("notify_failed", { detail: String(err?.message ?? err) });
    return { ok: false, detail: String(err?.message ?? err) };
  } finally {
    clearTimeout(timer);
  }
}

/** 有限次重试的投递（指数退避）。 */
export async function deliverReminder(message, webhookUrl, recorder, fetchImpl, opts = {}) {
  const attempts = opts.attempts ?? 3;
  const baseDelay = opts.baseDelayMs ?? 1000;
  let last = { ok: false, detail: "not attempted" };
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, baseDelay * 2 ** (i - 1)));
    last = await attemptWxPusher(message, webhookUrl, recorder, fetchImpl);
    if (last.ok) return last;
  }
  return last;
}
