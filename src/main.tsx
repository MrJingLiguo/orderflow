import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { getServerBase, setServerBase, setToken } from "./api";
import "./styles.css";

const isTauri = "__TAURI_INTERNALS__" in window;

// 错误可视化：任何 JS/Promise 错误直接显示在屏幕上，避免白屏无提示
function showFatal(text: string) {
  let el = document.getElementById("of-fatal");
  if (!el) {
    el = document.createElement("div");
    el.id = "of-fatal";
    el.style.cssText =
      "position:fixed;left:8px;right:8px;bottom:8px;z-index:99999;background:#a33a2c;color:#fff;" +
      "padding:10px;border-radius:8px;font-size:12px;white-space:pre-wrap;max-height:45vh;overflow:auto";
    document.body.appendChild(el);
  }
  el.textContent += text + "\n";
}

if (isTauri) {
  window.addEventListener("error", (e) => showFatal("JS错误: " + e.message));
  window.addEventListener("unhandledrejection", (e) => showFatal("Promise错误: " + String(e.reason)));
}

/** 安卓首启设置屏：填服务端地址 + 密码，验证通过后进入应用。 */
function MobileSetup({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState("");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState("");
  const [msgErr, setMsgErr] = useState(false);
  const [busy, setBusy] = useState(false);

  const go = async () => {
    const u = url.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/.+/.test(u)) {
      setMsg("请填写 http:// 开头的地址");
      setMsgErr(true);
      return;
    }
    setBusy(true);
    setMsg("正在连接…");
    setMsgErr(false);
    try {
      const res = await fetch(`${u}/api/auth/login`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw }),
      });
      if (!res.ok) {
        setMsg("密码不对或服务不可用");
        setMsgErr(true);
        setBusy(false);
        return;
      }
      const data = (await res.json()) as { token?: string };
      if (data.token) setToken(data.token);
      setServerBase(u);
      onDone();
    } catch {
      setMsg("连接失败，请检查地址和网络");
      setMsgErr(true);
      setBusy(false);
    }
  };

  const inputStyle = {
    width: "100%",
    padding: "10px 12px",
    fontSize: 15,
    border: "1px solid #c9ccc2",
    borderRadius: 8,
    marginBottom: 10,
  } as const;

  return (
    <div
      style={{
        fontFamily: '"PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif',
        background: "#f2f3ee",
        color: "#20241f",
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div style={{ width: "100%", maxWidth: 340 }}>
        <h1 style={{ fontSize: 19, margin: "0 0 4px" }}>订单跟进清单</h1>
        <p style={{ fontSize: 13, color: "#565b53", margin: "0 0 16px", lineHeight: 1.6 }}>
          填入服务端地址即可使用，例如 http://192.168.1.10:8787
        </p>
        <input
          style={inputStyle}
          placeholder="http://192.168.1.10:8787"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <input
          style={inputStyle}
          type="password"
          placeholder="访问密码"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        <div style={{ fontSize: 12.5, marginTop: 4, minHeight: 18, color: msgErr ? "#a33a2c" : "#565b53" }}>
          {msg}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void go()}
          style={{
            width: "100%",
            marginTop: 12,
            padding: 11,
            fontSize: 14,
            background: "#20241f",
            color: "#fbfbf8",
            border: "none",
            borderRadius: 8,
          }}
        >
          开始使用
        </button>
        <div style={{ marginTop: 14, fontSize: 12, color: "#8a8f85" }}>
          登录后即可查看待办；悬浮球需在系统设置中允许「显示在其他应用上层」。
        </div>
      </div>
    </div>
  );
}

function Boot() {
  const [ready, setReady] = useState(!isTauri || !!getServerBase());
  if (!ready) return <MobileSetup onDone={() => setReady(true)} />;
  return <App />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Boot />
  </StrictMode>
);

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  // 客户端更新依赖服务端即时下发新前端，禁用 SW 旧缓存：主动注销历史注册的 SW
  navigator.serviceWorker.getRegistrations().then((regs) => {
    for (const reg of regs) void reg.unregister();
  });
}
