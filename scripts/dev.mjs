// 一键启动开发环境：API 服务 + Vite 前端。
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

if (!existsSync("node_modules")) {
  console.error("请先运行 pnpm install");
  process.exit(1);
}

const procs = [
  spawn(process.execPath, ["server/index.mjs"], { stdio: "inherit", env: process.env }),
  spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host"], { stdio: "inherit", env: process.env }),
];

const stop = () => procs.forEach((p) => p.kill());
process.on("SIGINT", stop);
process.on("exit", stop);
