@echo off
rem 订单跟进清单 · 一键启动（生产模式）
cd /d "%~dp0"
if not exist node_modules (
  echo 首次运行：安装依赖...
  call pnpm install
)
if not exist dist (
  echo 构建前端...
  call pnpm build
)
start "" http://127.0.0.1:8787
node server/index.mjs
