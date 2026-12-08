# Codex Monitor 统一 JSON 协议 1.0

服务默认 `http://127.0.0.1:3210`，REST 前缀 `/api/v1`，实时端点 `/ws`。此服务独立运行，不通过它启动 Codex，不复用 Codex 登录认证。

AI Passport 的 LAN wire 协议独立定义于 [HANDHELD_PROTOCOL.md](HANDHELD_PROTOCOL.md)，协议名 `folotoy-codex-lan`，版本 1。以下 `/handhelds` 路由属于本机鉴权管理 API，设备不直接访问：

| 方法 | /api/v1 路径 | 用途 |
| --- | --- | --- |
| GET | /handhelds | 发现、配对请求、已配对设备及同步状态，不含密钥 |
| GET | /handhelds/preview | 实际将推送的裁剪快照 |
| GET | /handhelds/protocol | LAN 对接文档正文 |
| PUT | /handhelds/settings | 完整设置 enabled/includeText/intervalMs/taskLimit/sessionId |
| POST | /handhelds/scan | 异步扫描；通过状态查询结束 |
| POST | /handhelds/pair | deviceId；电脑发起配对 |
| POST | /handhelds/cancel | requestId；取消待确认请求 |
| POST | /handhelds/pause | deviceId + paused；暂停或恢复 |
| POST | /handhelds/unpair | deviceId；返回 localRevoked/remoteRevoked |

所有 REST 响应和 WebSocket 帧使用同一信封：

```json
{"protocolVersion":"1.0","requestId":"unique-id","timestamp":1796540000000,"ok":true,"data":{},"meta":{}}
```

错误使用 `ok: false, data: null, error: {code, message}`，配合 HTTP 400/401/403/404/500。时间一律为 Unix 毫秒；界面统一 Asia/Shanghai。未知字段省略或返回 null，不填虚构数值。JSON Schema 在 `shared/protocol.schema.json`，共享 TypeScript 在 `shared/types/Event.ts`。

## 本地鉴权

同源客户端通过 `GET /api/v1/bootstrap` 并携带 `x-monitor-client: 1` 获取本服务临时 `accessKey`。此密钥不是 Codex 的凭据，每次服务重启随机生成。之后使用 `Authorization: Bearer <accessKey>`。服务检查 Host 和 Origin，不开放 CORS。生成的密钥也位于服务自己的 `data/.access-key`，仅用于可信本地集成；绝不读取 Codex 的 auth.json。

PowerShell：

```powershell
$base='http://127.0.0.1:3210/api/v1'
$boot=Invoke-RestMethod "$base/bootstrap" -Headers @{'x-monitor-client'='1'}
$headers=@{Authorization="Bearer $($boot.data.accessKey)"}
Invoke-RestMethod "$base/query?resource=snapshot" -Headers $headers
Invoke-RestMethod "$base/events?limit=100&after=0" -Headers $headers
```

## 一个对外查询入口

`GET /query?resource=<resource>` 支持 `snapshot`、`sessions`、`events`、`usage`、`processes`、`capabilities`。与下列专用路由使用相同的对象和筛选参数。

| API | 返回内容 |
| --- | --- |
| GET /snapshot | 首页完整快照、来源状态、会话、用量、系统指标与能力 |
| GET /system/status | 服务健康、监听进度、索引状态与事件高水位 |
| GET /system/resources | current + history 系统指标 |
| GET /codex/detect | 进程检测与历史来源证据分开返回 |
| GET /codex/config | 本地 TOML 的脱敏投影 |
| GET /sessions | 分页会话列表 |
| GET /sessions/:id | 会话全部可用元信息 |
| GET /sessions/:id/events | 统一事件历史 |
| GET /sessions/:id/turns | 已导入的任务轮次 |
| GET /sessions/:id/history | 只读历史条目，排除 reasoning |
| GET /sessions/:id/files | 记录明确关联的文件变更 |
| GET /sessions/:id/diff | 项目级 Git diff，file 可选 |
| GET /events | 全局统一事件历史 |
| GET /commands | 命令聚合记录，可按 sessionId 筛选 |
| GET /files | 文件变更历史，可按 sessionId 筛选 |
| GET /outputs/:id | 独立保存的大输出，仅接受已登记 SHA256 标识 |
| GET /usage/summary | total、today、daily、sessions、projects 与统计口径 |
| GET /processes | 进程列表，无法准确关联的 sessionId 为 null |
| GET /git/status | sessionId 或已发现项目 cwd；不访问任意目录 |
| GET /alerts | 解析和采集错误，不记录失败行的完整正文 |
| GET /settings; PUT /settings | 读取和替换完整配置，通过 Zod 校验 |
| GET /sources | 监听、历史源、数据库结构与 App Server 状态 |
| GET /databases | 动态数据库 / 表 / 列目录 |
| GET /databases/rows | db、table、limit、offset、sessionId、search |
| GET /inventory | 技能、插件和自动化本地记录 |
| GET /capabilities | 可获取、部分可获取、未验证与不支持 |
| GET /protocol | JSON Schema |
| GET /export | 快照及当前分页事件，不声称一次导出全部历史 |
| POST /database/backup | 在服务 data 目录创建 SQLite 一致性备份 |
| POST /adapters/app-server/probe | 配置的 codex.exe 上进行独立只读协议探测 |

列表使用 `{rows,total,offset,limit}`。常用参数：`limit=1..500`、`offset`、`from`、`to`、`sessionId`、`turnId`、`category`、`eventType`、`source`、`search`。数据库浏览最多每页 100 行；搜索为最近 100 行窗口搜索，会明确标记。会话额外支持 `status`、`origin`、`project`、`archived=true|false`、`sort=updatedAt|createdAt`。

## MonitorEvent

```json
{
  "id":"sha256-or-uuid",
  "source":"rollout",
  "sessionId":"thread-id",
  "turnId":"turn-id",
  "itemId":"item-id",
  "timestamp":1796540000000,
  "category":"command",
  "eventType":"command.completed",
  "status":"COMPLETED",
  "confidence":1,
  "payload":{"command":"echo hello","output":"hello","exitCode":0},
  "parserVersion":1,
  "sequence":123
}
```

source 可为 rollout、local_db、windows、git、app_server。id 是稳定去重键，sequence 是本监控库的单调接收序号。历史补录会有早于当前时间的 timestamp，所以时间排序与序号排序不同。source 和 payload.provenance 保留来源证据；工具参数和输出做脱敏，不能反向恢复原始敏感数据。

## WebSocket 断线恢复

```javascript
const ws = new WebSocket('ws://127.0.0.1:3210/ws?after=123', ['codex-monitor', accessKey]);
```

meta.type 为 `hello`、`event`、`heartbeat`、`resync.required`。hello 包含当前高水位、最早保留序号与心跳间隔。首次连接可不传 after；断线重连传上次**已处理事件**的 sequence。服务最多回放 5000 个事件，超出窗口或数据库重建时发送 resync.required，消费者重新拉取快照并采用新高水位。按 id 去重。

服务每 15 秒发送 Ping，浏览器自动 Pong；也接受 `{ "type":"ping" }`。积压超过 8 MiB 时断开，消费者用游标重连。服务重启会更换访问密钥，客户端重新 bootstrap 后连接。

常见事件：session.discovered、session.updated、turn.started、turn.completed、turn.failed、turn.interrupted、message.user、message.delta、message.final、command.started、command.completed、file.changed、tool.called、tool.output、tool.completed、approval.requested、approval.resolved、input.requested、usage.updated、system.updated。只有实际源记录支持时才产生；message.delta 可能是落盘消息快照，不承诺逐 Token 增量。
