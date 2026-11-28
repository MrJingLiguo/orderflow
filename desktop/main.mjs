// 订单跟进清单 · PC 桌面端 exe
// 首次使用填服务端地址 → 打开置顶钉在桌面的小窗（可快速添加待办），
// 托盘可开完整界面。数据都在服务端，exe 只是一个壳。
import { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage, screen } from "electron";
import { join, dirname } from "node:path";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = join(app.getPath("userData"), "config.json");

function readConfig() {
  try {
    if (existsSync(CONFIG_FILE)) {
      const cfg = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
      if (cfg.serverUrl) return cfg;
    }
  } catch {}
  return null;
}

function saveConfig(cfg) {
  mkdirSync(dirname(CONFIG_FILE), { recursive: true });
  writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf8");
}

let win = null; // 置顶小窗
let fullWin = null; // 完整界面
let tray = null;
let setupWin = null; // 首次配置窗口
let serverUrl = "";
let pinned = false; // 默认不置顶，避免遮挡其它应用；托盘菜单可随时开启

const SETUP_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  body { font-family: "Microsoft YaHei UI", sans-serif; background:#fbfbf8; color:#20241f;
         display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }
  .box { width: 320px; }
  h1 { font-size: 17px; margin: 0 0 6px; }
  p { font-size: 12px; color:#565b53; margin: 0 0 14px; line-height:1.5; }
  input { width: 100%; box-sizing: border-box; padding: 9px 12px; font-size: 14px;
          border: 1px solid #c9ccc2; border-radius: 8px; outline: none; }
  input:focus { border-color: #b97e10; }
  button { width: 100%; margin-top: 12px; padding: 10px; font-size: 14px; border: none;
           background: #20241f; color: #fbfbf8; border-radius: 8px; cursor: pointer; }
  button:hover { background: #343a33; }
  .err { color:#a33a2c; font-size: 12px; margin-top: 8px; min-height: 16px; }
</style>
</head>
<body>
  <div class="box">
    <h1>订单跟进清单</h1>
    <p>填入服务端地址即可使用，例如：<br>http://192.168.1.10:8787（本机运行填 http://127.0.0.1:8787）</p>
    <input id="url" placeholder="http://127.0.0.1:8787" />
    <div class="err" id="err"></div>
    <button onclick="save()">开始使用</button>
  </div>
  <script>
    const { ipc } = window.orderflow;
    document.getElementById('url').focus();
    document.getElementById('url').addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    async function save() {
      const url = document.getElementById('url').value.trim().replace(/\\/+$/, '');
      const err = document.getElementById('err');
      if (!/^https?:\\/\\/.+/.test(url)) { err.textContent = '请填写 http:// 或 https:// 开头的地址'; return; }
      err.textContent = '正在连接…';
      try {
        if (typeof require === 'undefined') {
          err.textContent = '内部错误：require 不可用（沙箱未关闭）';
          return;
        }
        if (!ipc || typeof ipc.checkServer !== 'function') {
          err.textContent = '内部错误：IPC 桥未建立';
          return;
        }
        const ok = await Promise.race([
          ipc.checkServer(url),
          new Promise((_, rej) => setTimeout(() => rej(new Error('检查超时（6 秒无响应）')), 6000)),
        ]);
        if (!ok) { err.textContent = '连接失败，请确认服务已启动且地址正确'; return; }
        await ipc.saveConfig({ serverUrl: url });
        location.reload(); // 让主进程检测到配置完成
      } catch (e) {
        err.textContent = '内部错误：' + (e && e.message ? e.message : e);
      }
    }
  </script>
</body>
</html>`;

function createSetup() {
  setupWin = new BrowserWindow({
    width: 420,
    height: 320,
    resizable: false,
    autoHideMenuBar: true,
    backgroundColor: "#fbfbf8",
    // 本地受信 HTML + 用户自己的服务端；nodeIntegration 必须搭配 sandbox:false
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false },
  });
  const page = SETUP_HTML.replace(
    "const { ipc } = window.orderflow;",
    `const { ipcRenderer } = require('electron');
    const ipc = {
      checkServer: (u) => ipcRenderer.invoke('orderflow:check-server', u),
      saveConfig: (c) => ipcRenderer.invoke('orderflow:save-config', c),
    };`
  );
  setupWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
  setupWin.on("close", () => {
    if (!serverUrl) app.quit();
  });
}

function createMini() {
  const { workArea } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    width: 400,
    height: 640,
    x: workArea.x + workArea.width - 420,
    y: workArea.y + 60,
    minWidth: 320,
    minHeight: 420,
    autoHideMenuBar: true,
    alwaysOnTop: pinned,
    skipTaskbar: pinned,
    backgroundColor: "#fbfbf8",
    title: "订单跟进 · 桌面小窗",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true },
  });
  win.setAlwaysOnTop(pinned, "screen-saver");
  win.loadURL(`${serverUrl}/desktop.html`);
  win.on("close", (e) => {
    if (!(app.__quitting ?? false)) {
      e.preventDefault();
      win.hide();
    }
  });
}

function createFull() {
  if (fullWin && !fullWin.isDestroyed()) {
    fullWin.show();
    fullWin.focus();
    return;
  }
  fullWin = new BrowserWindow({
    width: 960,
    height: 800,
    autoHideMenuBar: true,
    backgroundColor: "#f2f3ee",
    title: "订单跟进清单",
  });
  fullWin.loadURL(serverUrl);
}

function togglePin() {
  pinned = !pinned;
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(pinned, "screen-saver");
    win.setSkipTaskbar(pinned);
  }
  rebuildTray();
}

function rebuildTray() {
  const menu = Menu.buildFromTemplate([
    { label: pinned ? "取消钉在桌面" : "钉在桌面（置顶）", click: togglePin },
    { label: "显示 / 隐藏小窗", click: () => (win.isVisible() ? win.hide() : win.show()) },
    { label: "完整界面（可管理项目）", click: createFull },
    { type: "separator" },
    { label: "重新设置服务端地址", click: resetServerAddress },
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        app.__quitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = join(__dirname, "..", "public", "icons", "icon-192.png");
  tray = new Tray(existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty());
  tray.setToolTip("订单跟进清单");
  rebuildTray();
  tray.on("click", () => (win.isVisible() ? win.hide() : win.show()));
}

// ---- IPC：配置与连通性检查 ----

ipcMain.handle("orderflow:get-config", () => readConfig());
ipcMain.handle("orderflow:save-config", (_e, cfg) => {
  const isFirstSetup = !serverUrl;
  saveConfig(cfg);
  serverUrl = cfg.serverUrl;
  if (isFirstSetup && cfg.serverUrl) {
    // 首次配置：立即进入主界面，不等轮询
    if (setupWin && !setupWin.isDestroyed()) {
      setupWin.destroy();
      setupWin = null;
    }
    createMini();
    if (!tray) createTray();
  }
  return true;
});
ipcMain.handle("orderflow:check-server", async (_e, url) => {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(`${url.replace(/\/+$/, "")}/api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
});
ipcMain.handle("orderflow:open-full", () => createFull());

app.whenReady().then(() => {
  const cfg = readConfig();
  if (cfg?.serverUrl) {
    serverUrl = cfg.serverUrl;
    createMini();
    createTray();
    if (process.argv.includes("--full")) createFull();
  } else {
    createSetup();
  }
});

// 配置完成后：关闭配置窗口，重建（或重载）小窗
setInterval(() => {
  if (!serverUrl && setupWin && !setupWin.isDestroyed()) {
    const cfg = readConfig();
    if (cfg?.serverUrl) {
      serverUrl = cfg.serverUrl;
      setupWin.close();
      setupWin = null;
      if (win && !win.isDestroyed()) {
        win.loadURL(`${serverUrl}/desktop.html`);
        win.show();
      } else {
        createMini();
      }
      if (!tray) createTray();
    }
  }
}, 600);

function resetServerAddress() {
  serverUrl = "";
  saveConfig({ serverUrl: "" });
  if (win && !win.isDestroyed()) win.hide();
  if (fullWin && !fullWin.isDestroyed()) fullWin.hide();
  createSetup();
}

app.on("window-all-closed", () => {
  // 小窗只是隐藏；真正退出走托盘菜单
});



