# 订单跟进清单（OrderFlow）

把每个订单的待办收在一处：哪个订单要催、催没催过、到点微信自动提醒你，不再漏催。

## 功能

- **项目管理**：名称必填、介绍选填；状态「进行中 / 已完成」。待办必须挂在未完成项目下；项目标记完成时里面未办待办自动完成。
- **一键完成 + 续办弹窗**：点圆圈完成待办时弹窗让你顺手记「下一件待办」，或把项目一并完成。
- **全局定时微信提醒**：在设置里定几个时间点（如 `09:00 21:30`），到点把**所有未完成待办**汇总成一条消息发出，无需逐条设置。每天每次只发一次。
- **微信 ClawBot（iLink）多账号**：通过官方微信 ClawBot 机器人连接个人微信，支持同时连接多个账号；也可添加 WxPusher / 企业微信 Webhook 机器人。
- **QQ 邮箱备份**：每天定时把所有待办发到 QQ 邮箱，账号和授权码放在 `config/email.json`。
- **备份与恢复**：一键导出全部数据的备份文件（JSON），随时用备份文件恢复。
- **多端**：
  - Web：部署到服务器（支持 Docker），浏览器和手机直接访问，支持 PWA。
  - Windows exe：Electron 桌面小窗，置顶钉在桌面、不占任务栏，点击即完成。

## 快速开始

```powershell
pnpm install     # 安装依赖
pnpm build       # 构建前端
pnpm start       # 启动服务，默认 http://127.0.0.1:8787
```

Windows 本机使用直接双击 **`启动.bat`**。

开发模式：`pnpm dev`（API :8787 + Vite :5173）。测试：`pnpm test`。

## 微信 ClawBot 连接（多账号）

1. 设置弹窗 → 「微信账号」→ 添加微信账号 → 弹出二维码。
2. 用要绑定的微信扫码确认，连接自动保存（bot_token），服务端长轮询常驻接收联系人。
3. **在微信 ClawBot 插件会话里给机器人发一条消息**——机器人会**秒回当前所有未完成待办**。这既是最可靠的查看方式，也让会话保持新鲜。
4. 可重复添加多个微信账号，提醒会发到所有已启用的账号。
5. 设置好提醒时间即可；点「立即发送一次汇总」立即验证（当前没有待办时不会发送并明确提示）。

> **使用建议**：每天给机器人发条消息（比如"早"），既能随时看待办，又保证会话新鲜。iLink 协议的 context_token 只有 **24 小时窗口**：超过 24 小时没互动，定时推送会明确提示"会话已过期"而不再假装发送成功；给机器人发一条消息即恢复。

## QQ 邮箱备份

1. 复制 `config/email.example.json` 为 `config/email.json`，填入：

```json
{
  "user": "你的QQ号@qq.com",
  "pass": "SMTP授权码",
  "to": "接收备份的邮箱"
}
```

2. 授权码获取：QQ 邮箱网页版 → 设置 → 账户 → 开启「IMAP/SMTP 服务」，生成授权码（不是 QQ 密码）。
3. 设置里勾选「邮件备份」，可单独指定发送时间（默认跟随提醒时间），每天发一封所有待办的备份邮件。

## 备份与恢复

- 设置 → 「备份与恢复」→ **导出备份文件**：下载 `orderflow-backup-日期.json`，包含全部项目、待办、微信账号与设置。
- **从备份文件恢复**：选择备份文件确认后覆盖当前数据，立即生效。建议定期导出，或用 Docker 卷 + 每日邮件双保险。

## Docker 部署（服务器）

```bash
docker compose up -d
# 访问 http://服务器IP:8787
```

数据与配置挂载在 `./data` 和 `./config`（含 email.json），升级镜像不丢数据。注意设置 `TZ=Asia/Shanghai`（compose 已配），提醒时间才准确。

手机（安卓）：同网络访问 `http://服务器IP:8787`，浏览器「添加到主屏幕」即可像 App 一样用。

## Windows 桌面 exe（钉在桌面）

```powershell
cd desktop
pnpm install
pnpm start          # 开发运行：360x560 置顶无边框小窗
pnpm dist           # 打包单文件 exe：dist/订单跟进-桌面小窗.exe
```

- exe 打开后小窗**置顶钉在桌面**（alwaysOnTop + 不占任务栏），只显示未完成待办，点击即完成。
- 托盘图标：显示/隐藏小窗、打开完整界面、退出。
- exe 需要 Web 服务在运行：本机用 `启动.bat`，或直接连服务器（设环境变量 `ORDERFLOW_URL=http://服务器IP:8787`）。
- 不想装 exe 也可以用轻量方案：`powershell -File scripts\desktop-mini.ps1`（浏览器小窗置顶）。

## 目录结构

```
server/            Express API + 提醒引擎
  store.mjs          数据存储（含备份恢复）
  clawbot.mjs        微信 ClawBot（iLink）客户端：扫码登录/长轮询/发消息
  smtp.mjs           QQ 邮箱 SMTPS 直发
  reminders.mjs      全局定时提醒引擎
src/               React 前端（看板、快速添加、续办弹窗、设置）
desktop/           Electron 桌面小窗（exe）
config/            email.example.json（复制为 email.json 填 QQ 邮箱）
Dockerfile         Docker 镜像 / docker-compose.yml
tests/             node:test 后端测试（11 个）
```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm start` | 启动生产服务（:8787） |
| `pnpm dev` | 开发模式（前后端热更新） |
| `pnpm build` | 类型检查 + 构建前端 |
| `pnpm test` | 运行后端测试 |
| `docker compose up -d` | 服务器部署 |

端口与数据目录可用环境变量 `PORT`、`ORDERFLOW_DATA_DIR` 覆盖；桌面 exe 用 `ORDERFLOW_URL` 指向服务地址。
