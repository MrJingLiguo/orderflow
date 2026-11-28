// 微信 ClawBot（iLink Bot API）客户端。
// 协议参考腾讯官方 @tencent-weixin/openclaw-weixin 插件：
//   登录：GET /ilink/bot/get_bot_qrcode?bot_type=3 → 轮询 /ilink/bot/get_qrcode_status
//   发送：POST /ilink/bot/sendmessage（Bearer bot_token 鉴权，需 context_token）
// 支持：扫码登录、凭证持久化、长轮询收消息缓存 context_token、给已知联系人主动推送。
import { randomBytes } from "node:crypto";

const DEFAULT_BASE = "https://ilinkai.weixin.qq.com";

// 对齐官方 @tencent-weixin/openclaw-weixin 插件的请求标识
const ILINK_APP_ID = "bot";
const CHANNEL_VERSION = "2.4.10";
// uint32: major<<16 | minor<<8 | patch，例如 2.4.10 -> 0x02040A
const ILINK_APP_CLIENT_VERSION = String(
  ((2 & 0xff) << 16) | ((4 & 0xff) << 8) | (10 & 0xff)
);
const BASE_INFO = { channel_version: CHANNEL_VERSION, bot_agent: "OrderFlow" };

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function randomUinHeader() {
  // 协议要求：随机 uint32 的十进制字符串再 base64
  const n = randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(n >>> 1), "utf8").toString("base64");
}

function authHeaders(botToken) {
  return {
    "Content-Type": "application/json",
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": randomUinHeader(),
    "iLink-App-Id": ILINK_APP_ID,
    "iLink-App-ClientVersion": ILINK_APP_CLIENT_VERSION,
    ...(botToken ? { Authorization: `Bearer ${botToken}` } : {}),
  };
}

export class ClawBotClient {
  /**
   * @param {object} opts
   * @param {string} opts.id            渠道 id
   * @param {string} [opts.baseUrl]     iLink 接入域名
   * @param {string} [opts.botToken]    扫码确认后返回的凭证
   * @param {(patch: object) => void} opts.onState  状态持久化回调
   * @param {(event: object) => void} [opts.onEvent] 日志回调
   * @param {(from: string, text: string) => void} [opts.onInbound] 收到用户消息回调
   */
  constructor({ id, baseUrl, botToken = "", users = {}, onState, onEvent, onInbound }) {
    this.id = id;
    this.baseUrl = (baseUrl || DEFAULT_BASE).replace(/\/+$/, "");
    this.botToken = botToken;
    this.users = users; // { from_user_id: { name?, contextToken, lastAt } }
    this.onState = onState ?? (() => {});
    this.onEvent = onEvent ?? (() => {});
    this.onInbound = onInbound ?? null;
    this.pollAbort = null;
    this.polling = false;
    this.updatesBuf = "";
    this.login = null; // { qrcode, imgBase64, status }
  }

  get loggedIn() {
    return Boolean(this.botToken);
  }

  // ---- 扫码登录 ----

  async startLogin() {
    const res = await fetch(`${this.baseUrl}/ilink/bot/get_bot_qrcode?bot_type=3`, {
      headers: authHeaders(""),
    });
    const text = await res.text().catch(() => "");
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {
      this.onEvent({ kind: "login_qrcode_raw", channelId: this.id, head: text.slice(0, 200) });
    }
    // 实测返回：qrcode_img_content 是一个 https 跳转链接（非图片），
    // 需要把该内容渲染成二维码；若真是 base64 图片则直接用。
    const qrcode = data.qrcode ?? data.Qrcode ?? data.qRCode ?? data.qrcode_str ?? "";
    const imgCandidates = [
      data.qrcode_img_content,
      data.qrcodeImg,
      data.qrcode_image,
      data.img_content,
      data.QrcodeImg,
    ];
    let img = "";
    const rawImg = imgCandidates.find((v) => typeof v === "string" && v.length > 0) ?? "";
    if (/^data:image\//.test(rawImg)) {
      img = rawImg;
    } else if (/^https?:\/\//.test(rawImg)) {
      img = ""; // 走下面的本地渲染
    } else if (rawImg && /^[A-Za-z0-9+/=\s]+$/.test(rawImg) && rawImg.length > 100) {
      img = `data:image/png;base64,${rawImg}`;
    }
    if (!qrcode) {
      throw new Error(
        `获取登录二维码失败：HTTP ${res.status}，返回字段：${Object.keys(data).join(",") || text.slice(0, 80)}`
      );
    }
    // 本地渲染：优先用跳转链接内容（手机扫码即达），退回 qrcode 串
    if (!img) {
      try {
        const { toDataURL } = await import("qrcode");
        img = await toDataURL(/^https?:\/\//.test(rawImg) ? rawImg : qrcode, { width: 220, margin: 1 });
      } catch (err) {
        this.onEvent({ kind: "login_qrcode_render_failed", channelId: this.id, detail: String(err?.message ?? err) });
        img = "";
      }
    }
    this.login = { qrcode, imgBase64: img, status: "waiting" };
    this.onEvent({
      kind: "login_started",
      channelId: this.id,
      keys: Object.keys(data).join(","),
      hasImg: Boolean(img),
    });
    return this.login;
  }

  /** 单次查询扫码状态；返回 {status, botToken?}。 */
  async checkLogin() {
    if (!this.login) throw new Error("尚未开始登录");
    const res = await fetch(
      `${this.baseUrl}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(this.login.qrcode)}`,
      { headers: authHeaders("") }
    );
    const data = await res.json().catch(() => ({}));
    const status = data.status ?? "waiting";
    this.login.status = status;
    if (status === "confirmed" || status === "success") {
      this.botToken = data.bot_token ?? data.botToken ?? "";
      const baseurl = data.baseurl ?? data.baseUrl;
      if (baseurl) this.baseUrl = String(baseurl).replace(/\/+$/, "");
      this.login.status = "confirmed";
      this.persist();
      this.onEvent({ kind: "login_confirmed", channelId: this.id });
      this.startPolling().catch(() => {});
    }
    return { status, botToken: this.botToken };
  }

  /** 等待扫码确认（最长 timeoutMs）。 */
  async waitForConfirm(timeoutMs = 180_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const { status } = await this.checkLogin();
      if (status === "confirmed") return true;
      if (status === "expired" || status === "canceled") return false;
      await sleep(2000);
    }
    return false;
  }

  logout() {
    this.botToken = "";
    this.stopPolling();
    this.users = {};
    this.login = null;
    this.persist();
  }

  // ---- 收消息：长轮询，缓存联系人 context_token ----

  async startPolling() {
    if (this.polling || !this.botToken) return;
    this.polling = true;
    this.onEvent({ kind: "polling_started", channelId: this.id });
    while (this.polling && this.botToken) {
      this.pollAbort = new AbortController();
      try {
        // 客户端超时必须 > 35s（服务器 hold 上限），推荐 40s
        const pollTimer = setTimeout(() => this.pollAbort.abort(), 40_000);
        const res = await fetch(`${this.baseUrl}/ilink/bot/getupdates`, {
          method: "POST",
          headers: authHeaders(this.botToken),
          body: JSON.stringify({
            get_updates_buf: this.updatesBuf,
            base_info: BASE_INFO,
          }),
          signal: this.pollAbort.signal,
        }).finally(() => clearTimeout(pollTimer));
        if (!res.ok) {
          this.onEvent({
            kind: "poll_http_error",
            channelId: this.id,
            status: res.status,
            resp: (await res.text().catch(() => "")).slice(0, 150),
          });
          if (res.status === 401) {
            this.onEvent({ kind: "token_invalid", channelId: this.id });
            break;
          }
          await sleep(5000);
          continue;
        }
        const data = await res.json().catch(() => ({}));
        this.updatesBuf = data.get_updates_buf ?? this.updatesBuf;
        // 注意：正常响应可能没有 ret 字段，undefined 视为成功
        if ((data.ret ?? 0) !== 0 || data.errcode) {
          this.onEvent({
            kind: "poll_ret_error",
            channelId: this.id,
            ret: data.ret,
            errcode: data.errcode,
            errmsg: data.errmsg,
          });
          await sleep(3000);
          continue;
        }
        const msgs = data.msgs ?? [];
        if (msgs.length > 0) {
          this.onEvent({ kind: "poll_msgs", channelId: this.id, count: msgs.length });
        }
        for (const msg of data.msgs ?? []) {
          if (msg.message_type !== 1) continue; // 只处理用户消息
          const from = msg.from_user_id;
          if (!from) continue;
          const text = msg.item_list?.[0]?.text_item?.text ?? "";
          const hadToken = Boolean(this.users[from]?.contextToken);
          this.users[from] = {
            ...(this.users[from] ?? {}),
            name: this.users[from]?.name ?? `用户 ${from.slice(0, 10)}`,
            contextToken: msg.context_token ?? this.users[from]?.contextToken ?? "",
            tokenAt: msg.context_token ? Date.now() : this.users[from]?.tokenAt,
            lastAt: new Date().toISOString(),
            lastText: text.slice(0, 200),
          };
          this.persist();
          if (this.onInbound && msg.context_token) {
            try {
              this.onInbound(from, text);
            } catch (err) {
              this.onEvent({ kind: "inbound_handler_error", channelId: this.id, detail: String(err?.message ?? err) });
            }
          }
        }
      } catch (err) {
        if (err?.name === "AbortError") break;
        await sleep(5000);
      }
    }
    this.polling = false;
  }

  stopPolling() {
    this.polling = false;
    this.pollAbort?.abort();
  }

  // ---- 发消息 ----

  /** 会话 token 有效期 24 小时（iLink 网关硬约束）。 */
  static CONTEXT_TTL_MS = 24 * 60 * 60 * 1000;

  contextValidAt(uid) {
    const u = this.users[uid];
    if (!u?.contextToken) return false;
    const at = u.tokenAt ?? (u.lastAt ? Date.parse(u.lastAt) : 0);
    return Date.now() - at < ClawBotClient.CONTEXT_TTL_MS;
  }

  /**
   * 给指定联系人发文本。contextToken 取该联系人最近一条入站消息；
   * 没有时先发送一条需要对方先给机器人发过消息（iLink 协议限制）。
   * @returns {{ok: boolean, detail: string}}
   */
  async sendText(toUserId, text) {
    if (!this.botToken) return { ok: false, detail: "未登录（缺少 bot_token）" };
    const known = this.users[toUserId];
    const contextToken = known?.contextToken;
    if (!contextToken) {
      return {
        ok: false,
        detail: `没有 ${toUserId} 的 context_token，请让对方先在微信里给这个机器人发一条消息`,
      };
    }
    if (!this.contextValidAt(toUserId)) {
      return {
        ok: false,
        detail: "会话已过期（超过 24 小时未互动）：请在微信里给机器人发一条消息恢复推送",
      };
    }
    try {
      // client_id 必须是 {前缀}:{毫秒}-{8hex} 格式，否则 iLink 返回 200 + message_id
      // 但消息静默不投递（实测踩坑，见 ILINK-BOT-GUIDE.md §5）
      const clientId = `orderflow:${Date.now()}-${randomBytes(4).toString("hex")}`;
      const res = await fetch(`${this.baseUrl}/ilink/bot/sendmessage`, {
        method: "POST",
        headers: authHeaders(this.botToken),
        body: JSON.stringify({
          msg: {
            from_user_id: "",
            to_user_id: toUserId,
            client_id: clientId,
            message_type: 2,
            message_state: 2,
            context_token: contextToken,
            item_list: [{ type: 1, text_item: { text } }],
          },
          base_info: BASE_INFO,
        }),
      });
      const body = await res.text().catch(() => "");
      let messageId = "";
      try {
        messageId = String(JSON.parse(body).message_id ?? "");
      } catch {}
      const ok = res.ok && messageId !== "";
      this.onEvent({
        kind: ok ? "send_ok" : "send_failed",
        channelId: this.id,
        to: toUserId,
        http: res.status,
        resp: body.slice(0, 200),
      });
      const detail = ok
        ? `iLink 已接收（message_id=${messageId}）`
        : `HTTP ${res.status} ${body.slice(0, 120)}`;
      return { ok, detail };
    } catch (err) {
      this.onEvent({ kind: "send_failed", channelId: this.id, to: toUserId, detail: String(err?.message ?? err) });
      return { ok: false, detail: String(err?.message ?? err) };
    }
  }

  /** 给该账号下所有已知联系人广播文本；token 过期的联系人跳过并说明。 */
  async broadcast(text) {
    const targets = Object.keys(this.users);
    if (targets.length === 0) {
      return {
        ok: false,
        detail: "还没有联系人：请先在微信里给这个机器人发一条消息，再点测试",
      };
    }
    const stale = targets.filter((uid) => !this.contextValidAt(uid));
    const live = targets.filter((uid) => this.contextValidAt(uid));
    if (live.length === 0) {
      return {
        ok: false,
        detail: "会话已过期（超过 24 小时未互动）：请在微信里给机器人发一条消息恢复推送",
      };
    }
    const results = [];
    for (const uid of live) {
      const r = await this.sendText(uid, text);
      results.push({ uid, name: this.users[uid]?.name ?? uid, ...r });
      await sleep(500); // 轻微限速
    }
    const okN = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok);
    const detail =
      `发送到 ${okN}/${live.length} 个联系人` +
      (stale.length ? `（${stale.length} 个会话已过期跳过）` : "") +
      (failed.length ? `；失败：${failed.map((f) => `${f.name}(${f.detail})`).join("、")}` : "");
    return { ok: okN > 0, detail };
  }

  snapshot() {
    return {
      id: this.id,
      baseUrl: this.baseUrl,
      botToken: this.botToken,
      users: this.users,
    };
  }

  persist() {
    this.onState(this.snapshot());
  }
}
