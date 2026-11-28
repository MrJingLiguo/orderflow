// 渲染进程桥（CJS，沙箱兼容）：配置读写、服务端连通性检查、打开完整界面。
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("orderflow", {
  getConfig: () => ipcRenderer.invoke("orderflow:get-config"),
  saveConfig: (cfg) => ipcRenderer.invoke("orderflow:save-config", cfg),
  checkServer: (url) => ipcRenderer.invoke("orderflow:check-server", url),
  openFull: () => ipcRenderer.invoke("orderflow:open-full"),
});
