# iLink 个人微信机器人接入指南（跨项目复用）

> 本文从本项目（微信日程助手）的真实联调实现中提炼，目标是让**任何新项目**照此接入
> 个人微信机器人：扫码绑定 → 收消息 → 回复/主动推送。协议为微信官方 iLink Bot 网关
> （`https://ilinkai.weixin.qq.com`）的开源逆向对齐版，参考文档：
> `github.com/hao-ji-xing/openclaw-weixin/blob/main/weixin-bot-api.md`（2026-09 实测对齐）。
>
> 本仓库参考实现（按阅读顺序）：
> - `backend/app/services/wechat_bot.py` —— 协议客户端 `ILinkClient` + 长轮询 `WechatPoller` + 消息管道
> - `backend/app/api/wechat.py` —— 绑定/解绑/状态 HTTP 路由
> - `backend/app/services/scheduler.py` —— 到点主动推送（`send_reminder` / `_send_via_channel` / `_valid_context_token`）

---

## 1. 它是什么、不是什么

- **是**：个人微信扫码授权后得到一个 bot 会话凭据，机器人可收发该会话内的微信消息。
  无需公众号/企业微信/审核资质，个人开发者即可用。
- **不是**：公众号被动回复（无 XML 回包）、企业微信应用（无 corpid/secret）。
  纯 HTTP/JSON 长轮询，任何语言都能接。

## 2. 协议总览

Base URL：`https://ilinkai.weixin.qq.com`（建议做成配置项 `ILINK_API_BASE`）。

| 接口 | 方法 | 用途 |
|---|---|---|
| `/ilink/bot/get_bot_qrcode?bot_type=3` | GET | 获取登录二维码 payload |
| `/ilink/bot/get_qrcode_status?qrcode=...` | GET | 轮询扫码状态 |
| `/ilink/bot/getupdates` | POST | 长轮询收消息（游标式） |
| `/ilink/bot/sendmessage` | POST | 发消息（回复/主动推送） |

**每个请求都要带这三个头**：

```
Content-Type: application/json
AuthorizationType: ilink_bot_token
X-WECHAT-UIN: base64(字符串形式的随机 uint32)   # 每次请求随机生成，防重放
Authorization: Bearer <bot_token>               # 收发消息接口必带；二维码两接口可不带
```

**统一响应包络**：HTTP 状态码恒为 200，业务结果看 body：

```json
{ "ret": 0, "errmsg": "...", ...其余业务字段 }
```

`ret != 0` 即业务失败。**注意**：网络层失败（超时/非 200/非 JSON/形状不对/ret≠0）
要统一包成一个异常类型向上抛，调用方只需捕获一种。

## 3. 绑定流程（扫码登录）

```
前端                 你的后端                        iLink 网关
 │ POST /api/wechat/qrcode │                              │
 │────────────────────────>│ GET /get_bot_qrcode?bot_type=3 │
 │                         │──────────────────────────────>│
 │ {qrcode_url, qrcode_id} │   {qrcode, qrcode_img_content} │
 │<────────────────────────│<──────────────────────────────│
 │  (展示二维码，开始轮询)   │                              │
 │                         │                              │
 │ 用户用微信扫码并确认 ─────┼──────────────────────────────>│ (微信侧)
 │ GET /qrcode/{id}/status │                              │
 │────────────────────────>│ GET /get_qrcode_status?qrcode= │
 │   status: wait          │──────────────────────────────>│
 │   status: scanned       │   {status, bot_token?, baseurl?}│
 │   status: confirmed ────│<──────────────────────────────│
 │   + bound: true         │  bot_token 加密落库 → 绑定完成   │
```

要点与坑：

1. **`qrcode_img_content` 不是图片**——实测是待编码内容（`liteapp.weixin.qq.com`
   落地页 URL），需本地用 qrcode 库渲染成 PNG 再给前端 `<img>`（可返回 data URL）。
2. `qrcode` 字符串才是查状态用的标识；`qrcode_id` 是你自己的会话号（进程内存
   TTL 5 分钟即可，重启丢失重新扫码属可接受代价）。
3. `status` 取值：`wait → scanned → confirmed`。`confirmed` 时响应带
   `bot_token`（可能还有 `baseurl`，实测与统一 base 同域，可先忽略）。
4. **`confirmed` 响应里没有对端 openid**。机器人对端的微信 id（下文 `wx_openid`）
   要等第一条 inbound 消息的 `from_user_id` 补记——绑定完成 ≠ 能主动推送，
   第一次能推送要等用户先发一句话。
5. `bot_token` 是长期凭据，落库必须加密（如 Fernet，主密钥放环境变量）。
6. 解绑 = 清空本地存储的 bot_token / context_token / openid / 过期时间，不触网关。

## 4. 收消息：长轮询 getupdates

```json
POST /ilink/bot/getupdates
{
  "get_updates_buf": "<上次响应原样回传的游标，首次为空字符串>",
  "base_info": {"channel_version": "1.0.2"}
}
```

响应：`{ "msgs": [...], "get_updates_buf": "<新游标>" }`

- **游标必须每次原样回传**，否则会重复收到旧消息（游标存内存即可，重启从空
  重拉一次可接受）。
- 服务器 hold ≤ 35s；**客户端 HTTP 超时必须 > 35s**（本项目用 40s），否则永远
  超时收不到消息。
- 多用户架构：每个绑定用户持有自己的 `bot_token`，各自独立长轮询；每 5s 扫一遍
  已绑定用户逐个拉取。
- 凭据无效/网络失败用**指数退避**（如 `min(300s, 5s·2^n)`），成功清零；轮询主循环
  永不退出，单用户故障不能杀死整个任务。

inbound 消息结构（只处理 `message_type == 1`，即用户发来的文本）：

```json
{
  "message_type": 1,
  "from_user_id": "对端微信 id —— 即你的 wx_openid",
  "context_token": "新鲜会话凭据（见 §6）",
  "item_list": [ { "type": 1, "text_item": { "text": "用户发的话" } } ]
}
```

收到消息时的三件事：

1. 若本地还没记 `wx_openid` → 把 `from_user_id` 补记落库（首条消息）。
2. 若带 `context_token` → **加密落库并把过期时间刷新为 now + 24h**（这是整个
   主动推送能力的生命线）。
3. 送入你的业务管道（解析 → 处理 → 生成回复文本），单条处理套总超时（如 150s），
   防止一步卡死冻结整个轮询循环。

## 5. 发消息：sendmessage

```json
POST /ilink/bot/sendmessage
{
  "msg": {
    "from_user_id": "",
    "to_user_id": "<wx_openid，即对端 from_user_id>",
    "client_id": "<格式见下>",
    "message_type": 2,
    "message_state": 2,
    "context_token": "<最近一条 inbound 的 context_token>",
    "item_list": [ { "type": 1, "text_item": { "text": "要发的文本" } } ]
  }
}
```

**`client_id` 是必填且格式有讲究**（2026-09-13 实测踩坑）：

```
client_id = "{自定义前缀}:{毫秒时间戳}-{8位hex}"
例：scheduler-bot:1726195200000-a3f81c2d
```

官方客户端用它做消息关联/去重。**缺失时 iLink 返回 200 + message_id，但消息
根本不会投递到会话**——静默失败，必须按此格式生成。

`message_type=2` 表示 BOT 发出；`message_state=2`（FINISH）表示完整消息。
回复成功响应含 `message_id`，可记日志。

## 6. context_token 的 24 小时窗口（架构核心约束）

- 每条 inbound 消息都带新鲜的 `context_token`；**sendmessage 必须带最近一条的
  token，否则无法关联到正确对话**。
- token 只有 **24 小时窗口**：超时后主动推送全部失败（网关拒绝）。
- 推荐策略（本项目做法）：
  1. 每收到一条消息就刷新落库的 token 与过期时间——**用户保持互动 = 推送可达**；
  2. 到点主动推送前先校验本地过期时间，无效则不发，**写一条 failed 业务日志**；
  3. 用户下次来消息时，把"最近有 N 条提醒因超过 24 小时未互动发送失败"追加到
     回复里提示，引导用户聊两句恢复推送。
- 设计含义：**不要承诺"随时主动推送"**。产品话术和预期管理要围绕
  "保持互动才能收到提醒"来设计。

## 7. 踩坑清单（汇总）

| # | 坑 | 后果 | 正确做法 |
|---|---|---|---|
| 1 | `client_id` 缺失/格式不对 | HTTP 200 + message_id 但**消息不投递**（静默失败） | `{前缀}:{毫秒}-{8hex}` |
| 2 | `get_updates_buf` 游标不回传 | 重复收到旧消息 | 每请求原样回传最新游标 |
| 3 | getupdates 客户端超时 ≤ 35s | 永远超时，收不到任何消息 | 超时设 > 35s（推荐 40s） |
| 4 | 把 `qrcode_img_content` 当图片直接展示 | 前端显示破图 | 本地渲染成二维码 PNG |
| 5 | 以为 confirmed 会返回 openid | 绑定后无法回复/推送 | 首条 inbound 的 `from_user_id` 补记 |
| 6 | context_token 明文落库 | 凭据泄露 | Fernet 等对称加密，主密钥走环境变量 |
| 7 | 轮询循环被单用户异常杀死 | 全部用户断线 | 单用户隔离 + 指数退避 + 主循环永不退出 |
| 8 | 忘记 `AuthorizationType: ilink_bot_token` 头 | 鉴权失败 | 三个头固定模板，随机 UIN 每次生成 |
| 9 | 用 HTTP 状态码判断业务成败 | 失败被当成功 | 只认 body 里的 `ret` |

## 8. 最小可用客户端（伪代码）

```python
class ILinkClient:
    base = "https://ilinkai.weixin.qq.com"

    def _headers(self, bot_token=None):
        return {
            "Content-Type": "application/json",
            "AuthorizationType": "ilink_bot_token",
            "X-WECHAT-UIN": b64encode(str(randbits(32)).encode()),
            **({"Authorization": f"Bearer {bot_token}"} if bot_token else {}),
        }

    # 绑定：二维码 + 状态轮询
    def get_bot_qrcode(self):    return GET("/ilink/bot/get_bot_qrcode", params={"bot_type": 3})
    def get_qrcode_status(self, qrcode): return GET("/ilink/bot/get_qrcode_status", params={"qrcode": qrcode})

    # 收：长轮询（timeout=40 > 35s hold）
    def get_updates(self, bot_token, buf=""):
        d = POST("/ilink/bot/getupdates",
                 {"get_updates_buf": buf, "base_info": {"channel_version": "1.0.2"}},
                 bot_token=bot_token, timeout=40)
        return d.get("msgs", []), d.get("get_updates_buf", buf)

    # 发：回复/推送
    def send_message(self, bot_token, to_user_id, text, context_token):
        return POST("/ilink/bot/sendmessage", {"msg": {
            "from_user_id": "", "to_user_id": to_user_id,
            "client_id": f"mybot:{int(time*1000)}-{token_hex(4)}",
            "message_type": 2, "message_state": 2,
            "context_token": context_token,
            "item_list": [{"type": 1, "text_item": {"text": text}}],
        }}, bot_token=bot_token)
```

每个方法统一：非 200 / 非 JSON / `ret != 0` → 抛同一种异常，调用方只捕一种。

## 9. 快速自检清单

- [ ] 绑定页能显示二维码（本地渲染 PNG），扫码后 status 能走到 confirmed
- [ ] confirmed 后 `bot_token` 加密落库
- [ ] 用户发来第一条消息：`wx_openid` 补记、`context_token` 落库且过期时间 = now+24h
- [ ] 回复能到达微信会话（`client_id` 格式正确）
- [ ] 停止互动 24h 后主动推送失败有 failed 日志，再次互动能恢复推送
- [ ] 拔网线/换无效 token：轮询退避重试，主循环不退出
