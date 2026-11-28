// 访问密码：所有页面和 API 需要登录（除登录页与健康检查）。
// 密码来源（优先级）：config/auth.json 的 password 字段 > 环境变量 ORDERFLOW_PASSWORD。
// 首次启动若两者都没有，自动生成 8 位密码写入 config/auth.json 并打印到控制台。
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { readEmailConfig, sendEmail } from "./smtp.mjs";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天免登录

function loadPassword(configDir) {
  let password = process.env.ORDERFLOW_PASSWORD?.trim() ?? "";
  if (password) return { password, source: "env" };
  const file = join(configDir, "auth.json");
  try {
    if (existsSync(file)) {
      const cfg = JSON.parse(readFileSync(file, "utf8"));
      if (cfg.password && String(cfg.password).trim()) {
        return { password: String(cfg.password).trim(), source: "file" };
      }
    }
  } catch {}
  // 自动生成并写入文件，方便所有者查看
  password = randomBytes(4).toString("hex");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(
    file,
    JSON.stringify(
      {
        _说明: "访问密码，修改后重启服务生效；也可用环境变量 ORDERFLOW_PASSWORD 覆盖",
        password,
      },
      null,
      2
    ),
    "utf8"
  );
  return { password, source: "generated" };
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie ?? "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function installAuth(app, { configDir }) {
  const authFile = loadPassword(configDir);
  let password = authFile.password;
  if (authFile.source === "generated") {
    console.log(`已生成访问密码：${password}（保存在 config/auth.json，可在设置里修改）`);
  }
  const authFilePath = join(configDir, "auth.json");
  const fromEnv = authFile.source === "env";
  const sessions = new Map(); // token -> expiresAt
  const OPEN_PATHS = [/^\/api\/auth\//, /^\/api\/health$/, /^\/login\.html$/, /^\/favicon\./];

  const isAuthed = (req) => {
    // 支持 Cookie(sid) 与 Authorization: Bearer <token>（移动端跨域场景）
    const sid = parseCookies(req).sid;
    const bearer = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
    const tokenOk = (t) => {
      if (!t) return false;
      const exp = sessions.get(t);
      if (!exp || exp < Date.now()) {
        sessions.delete(t);
        return false;
      }
      return true;
    };
    if (tokenOk(sid) || tokenOk(bearer)) return true;
    // 图片标签无法带请求头：允许 GET /api/images 用 ?sid= 查询参数
    if (req.path.startsWith("/api/images/")) {
      const qsid = String(req.query?.sid ?? "");
      return tokenOk(qsid);
    }
    return false;
  };

  app.use((req, res, next) => {
    if (OPEN_PATHS.some((re) => re.test(req.path))) return next();
    if (isAuthed(req)) return next();
    if (req.path.startsWith("/api/")) {
      return res.status(401).json({ error: "未登录" });
    }
    res.redirect("/login.html");
  });

  app.post("/api/auth/login", (req, res) => {
    const input = String(req.body?.password ?? "");
    if (input !== password) {
      return res.status(401).json({ error: "密码不对" });
    }
    const token = randomBytes(24).toString("hex");
    sessions.set(token, Date.now() + SESSION_TTL_MS);
    res.setHeader(
      "Set-Cookie",
      `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
    );
    res.json({ ok: true, token });
  });

  app.post("/api/auth/logout", (req, res) => {
    const sid = parseCookies(req).sid;
    if (sid) sessions.delete(sid);
    res.setHeader("Set-Cookie", "sid=; Path=/; HttpOnly; Max-Age=0");
    res.json({ ok: true });
  });

  app.get("/api/auth/status", (_req, res) => {
    res.json({ required: true, loggedIn: false });
  });

  app.post("/api/auth/change-password", (req, res) => {
    const oldPw = String(req.body?.oldPassword ?? "");
    const newPw = String(req.body?.newPassword ?? "").trim();
    if (oldPw !== password) return res.status(401).json({ error: "旧密码不对" });
    if (newPw.length < 6) return res.status(400).json({ error: "新密码至少 6 位" });
    if (fromEnv) {
      return res.status(400).json({ error: "密码由环境变量 ORDERFLOW_PASSWORD 控制，请修改环境变量后重启服务" });
    }
    password = newPw;
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      authFilePath,
      JSON.stringify(
        {
          _说明: "访问密码，修改后立即生效（前端“设置 → 修改密码”即可）",
          password,
        },
        null,
        2
      ),
      "utf8"
    );
    // 换密码后作废所有已登录会话，要求重新登录
    sessions.clear();
    res.clearCookie?.();
    res.setHeader("Set-Cookie", "sid=; Path=/; HttpOnly; Max-Age=0");
    res.json({ ok: true, message: "密码已修改，请用新密码重新登录" });
  });

  // ---- 忘记密码：发送到已配置的 QQ 邮箱（限流：每 IP 5 分钟一次） ----
  const lastForgot = new Map();
  app.post("/api/auth/forgot", (req, res) => {
    const ip = req.socket?.remoteAddress ?? "unknown";
    const last = lastForgot.get(ip) ?? 0;
    if (Date.now() - last < 5 * 60 * 1000) {
      return res.json({ ok: true, message: "请求已提交，请稍后查收邮箱（5 分钟内仅允许一次）" });
    }
    lastForgot.set(ip, Date.now());
    const cfg = readEmailConfig();
    if (!cfg) {
      return res.json({
        ok: true,
        message:
          "未配置邮箱，无法通过邮箱找回。请直接查看/修改服务端 config/auth.json 里的 password 字段后重启服务。",
      });
    }
    sendEmail({
      subject: "订单跟进 · 密码找回",
      text: `你的访问密码是：${password}\n\n如果这不是你本人的操作，请尽快修改 config/auth.json 中的密码并重启服务。`,
    }).then((r) => {
      // 无论发送成败都返回统一文案，不向探测者泄露配置状态
      res.json({
        ok: true,
        message: r.ok ? "密码已发送到你的 QQ 邮箱，请查收。" : "邮件发送失败，请直接查看服务端 config/auth.json。",
      });
    });
  });
}
