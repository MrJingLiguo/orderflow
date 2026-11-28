// 极简 SMTPS 客户端（QQ 邮箱）：465 端口隐式 TLS，AUTH LOGIN，发送纯文本/HTML 摘要。
// 账号与授权码放在 config/email.json：{ "user": "xxx@qq.com", "pass": "授权码", "to": "xxx@qq.com" }
import tls from "node:tls";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CONFIG_PATH =
  process.env.ORDERFLOW_EMAIL_CONFIG ??
  join(dirname(fileURLToPath(import.meta.url)), "..", "config", "email.json");

export function readEmailConfig() {
  if (!existsSync(CONFIG_PATH)) return null;
  try {
    const cfg = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    if (!cfg.user || !cfg.pass) return null;
    return { user: String(cfg.user), pass: String(cfg.pass), to: String(cfg.to || cfg.user) };
  } catch {
    return null;
  }
}

export function emailConfigured() {
  return readEmailConfig() !== null;
}

class SmtpSession {
  constructor(socket) {
    this.socket = socket;
    this.buffer = "";
    this.code = 0;
    this.queue = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      const onError = (err) => reject(new Error(`连接失败: ${err.message}`));
      this.socket.once("error", onError);
      this.socket.once("close", () => reject(new Error("SMTP 连接被关闭")));
      // tls.connect 已自动开始连接；RFC 5321 要求先收到 220 问候再发命令（QQ 严格执行）
      this.waitResponse()
        .then((code) => {
          if (code !== 220) {
            reject(new Error(`意外的问候码 ${code}`));
          } else {
            this.socket.removeListener("error", onError);
            resolve();
          }
        })
        .catch((e) => {
          this.socket.removeListener("error", onError);
          reject(e);
        });
    });
  }

  waitResponse() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("SMTP 响应超时")), 20000);
      const onData = (chunk) => {
        this.buffer += chunk.toString("utf8");
        // 多行响应以 "250-..." 延续，最后一行 "250 ..."
        const lines = this.buffer.split(/\r?\n/);
        if (lines.length >= 2 && /^\d{3} /.test(lines[lines.length - 2])) {
          const last = lines[lines.length - 2];
          this.socket.removeListener("data", onData);
          clearTimeout(timer);
          this.buffer = "";
          const code = parseInt(last.slice(0, 3), 10);
          this.code = code;
          if (code >= 400) reject(new Error(`SMTP ${code}: ${last.slice(4)}`));
          else resolve(code);
        }
      };
      this.socket.on("data", onData);
    });
  }

  async cmd(line) {
    this.socket.write(`${line}\r\n`);
    return this.waitResponse();
  }
}

function encodeHeader(text) {
  return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

/**
 * 发送邮件。返回 {ok, detail}。
 * attachment: { filename, base64 } 可选，发送完整备份文件用。
 */
export async function sendEmail({ subject, text, attachment }, cfgOverride, deps = {}) {
  const cfg = cfgOverride ?? readEmailConfig();
  if (!cfg) return { ok: false, detail: "未配置 config/email.json" };

  const connect = deps.connect ?? ((host, port) => tls.connect({ host, port, servername: host }));
  const socket = connect("smtp.qq.com", 465);
  const session = new SmtpSession(socket);

  try {
    await session.connect();
    await session.cmd("EHLO orderflow");
    await session.cmd("AUTH LOGIN");
    await session.cmd(Buffer.from(cfg.user).toString("base64"));
    await session.cmd(Buffer.from(cfg.pass).toString("base64"));
    await session.cmd(`MAIL FROM:<${cfg.user}>`);
    await session.cmd(`RCPT TO:<${cfg.to}>`);
    await session.cmd("DATA");

    const boundary = `orderflow-${Date.now()}`;
    const headers = [
      `From: OrderFlow <${cfg.user}>`,
      `To: <${cfg.to}>`,
      `Subject: ${encodeHeader(subject)}`,
      "MIME-Version: 1.0",
    ];
    let body;
    if (attachment) {
      headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`, "");
      body = [
        `--${boundary}`,
        'Content-Type: text/plain; charset="UTF-8"',
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from(text, "utf8").toString("base64"),
        `--${boundary}`,
        `Content-Type: application/json; name="${attachment.filename}"`,
        "Content-Transfer-Encoding: base64",
        `Content-Disposition: attachment; filename="${attachment.filename}"`,
        "",
        attachment.base64.replace(/(.{76})/g, "$1\r\n"),
        `--${boundary}--`,
        "",
      ].join("\r\n");
    } else {
      headers.push(
        'Content-Type: text/plain; charset="UTF-8"',
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from(text, "utf8").toString("base64"),
        "."
      );
      body = null;
    }
    const payload = attachment
      ? [...headers, body, "."].join("\r\n")
      : headers.join("\r\n");
    await session.cmd(payload);
    await session.cmd("QUIT");
    return { ok: true, detail: attachment ? "邮件已发送（含备份附件）" : "邮件已发送" };
  } catch (err) {
    try {
      socket.destroy();
    } catch {}
    return { ok: false, detail: String(err?.message ?? err) };
  }
}
