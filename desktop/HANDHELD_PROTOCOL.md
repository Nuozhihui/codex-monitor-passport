# AI Passport ↔ Codex Monitor：局域网对接协议 v1

本文件是电脑端与手持端的共同接口约定。手持固件由另一个窗口开发；不要把当前原厂固件当成已经实现本协议。电脑端实现位于 `backend/src/services/handheld*.ts`，常量与接口位于 `shared/types/Handheld.ts`。

**固定协议标识**：`protocol="folotoy-codex-lan"`、`version=1`。JSON UTF-8，无 BOM。字段名大小写敏感。Unix 时间为毫秒；不要求设备开机时已有网络时间。

附带可复现签名测试向量：[shared/handheld-v1-vectors.json](shared/handheld-v1-vectors.json)。这是固定的公开测试密钥，禁止作为真实配对密钥。每条含 raw 字符串、原始 UTF-8 hex 和预期签名；JSON 中 `\n` 解码后是一个 LF byte，输入不包含 BOM 或结尾换行。先核对向量再做真实联调，尤其检查中文 UTF-8 与 query 顺序。

## 1. 架构和端口

电脑和手持设备加入同一个 IPv4 局域网。无需公网、MQTT、云端账号、串口或 PC 防火墙固定 TCP 入站端口。

- 设备监听 UDP `0.0.0.0:41234`，回答发现请求。
- 设备监听 HTTP `0.0.0.0:41235`（默认；可在发现应答中指定其他 1024–65535 端口）。
- 电脑从每张私网 IPv4 网卡的临时 UDP 端口，向其子网广播地址 `:41234` 发送发现请求。
- 设备把发现应答**单播回请求报文的来源 IP 和来源端口**，不能固定回 41234。
- 配对、状态轮询、数据同步均由电脑发起 HTTP 请求，设备不连接电脑的 3210/8765 页面。
- 电脑管理服务继续只监听 `127.0.0.1:3210`，只允许本机鉴权访问。
- 电脑约每 30 秒自动发现；点击“扫描局域网”立即发现。每轮持续约 3.5 秒，在 0/600/1600 ms 重发，同轮 nonce 不变。设备适当随机延迟 0–150 ms 回包，避免多设备同时回应。

无需扫描整个网段的所有 TCP 端口。只有实现本协议且明确应答的设备才会显示。PC 只接受 RFC1918 私网、当前网卡同子网的 IPv4 来源；VPN、访客网络、AP 隔离、Wi-Fi 漫游跨网段可能造成发现失败。

## 2. 设备身份

`deviceId` 是设备稳定身份，1–80 字符，只允许 `[A-Za-z0-9_-]`。推荐 `passport_` + 不带冒号的小写 Wi-Fi MAC，例如 `passport_aabbccddeeff`。设备重启、IP 变化不应改变它。

`pcId` 是电脑客户端首次启动生成并保存的 UUID；`pcName` 是电脑名称（最多 64 字符）。

设备显示名称 `name` 最多 64 字符。`model` 必须为 `ai-passport`，其他产品不能冒用该值。`firmware` 为固件版本字符串，最多 64 字符。

## 3. 发现

电脑 → UDP 广播（单个报文最大 2048 bytes）：

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"discovery.request","nonce":"1234567890abcdef1234567890abcdef","pcId":"cdca8c30-00e1-43c5-9182-d75976edbc29","pcName":"WORK-PC"}
```

设备 → UDP 单播回来源：

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"discovery.response","nonce":"1234567890abcdef1234567890abcdef","deviceId":"passport_aabbccddeeff","name":"我的 AI Passport","model":"ai-passport","firmware":"codex-handheld-1.0.0","httpPort":41235}
```

必须回显本轮 nonce（32 个小写十六进制字符）。电脑只使用 UDP 来源 IP，不读取应答里自报的 URL/IP。未配对时的发现只是候选线索，不能当作认证。设备已配对时仍应答，以便 DHCP 改 IP 后找回。

电脑发现缓存有效 60 秒、最多 64 台；配对记录最多 8 台。扫描不会自动向新设备请求配对，也不会自动同意。

## 4. 签名规则（所有 HTTP 应答及配对后的 HTTP 请求）

电脑在每次发起配对时生成 `secret`：32 个随机 bytes，编码为 64 个小写 hex 字符。

所有设备 HTTP 成功应答都带：

```text
Content-Type: application/json
X-Folo-Signature: <64个小写hex字符>
```

签名算法：`hex_lower(HMAC-SHA256(hex_decode(secret), raw_bytes))`。

- **有 JSON body 的请求与应答**：对实际发送的整个 HTTP body UTF-8 bytes 签名。不要先重新序列化 JSON，不要规范化空格或调整字段顺序。接收端先按原始 bytes 验签，再解析 JSON。
- **GET / DELETE 无 body 请求**：签名输入为 UTF-8 字符串 `METHOD + "\n" + request_target`，例如：
  `GET\n/folo/v1/challenge?pairingId=...&pcId=...&requestNonce=...`。query 参数顺序也属于签名。
- 首次配对 POST 的 body 已包含 secret，设备从原始 body 解析后，可用其中 secret 验证该请求签名，并对响应签名。不要把 secret 写入串口日志。
- 设备失败响应可以返回 400/401/403/404/409/413/429/503；有已知密钥时仍需签名。电脑任何 HTTP 非 200/202 状态都当作失败，不跟随重定向。
- 不采用电脑管理 API 的 `{ok,data}` 信封；以下 wire JSON 对象直接作为 body。
- 应答最多 8192 bytes。电脑每次请求总超时 3 秒，HTTP 无长轮询。HTTP/1.1 使用 Content-Length；设备还应给收包设置上限和超时。

Python 签名参考（手持端可用 ESP-IDF 的 mbedTLS HMAC）：

```python
import hmac, hashlib
digest = hmac.new(bytes.fromhex(secret_hex), body_bytes, hashlib.sha256).hexdigest()
```

这套 v1 使用可信 LAN 上的 HTTP。签名提供配对后的完整性和身份验证，**不加密**标题与进展；首次配对 secret 会通过 LAN HTTP 传送，六位码不能抵御主动中间人。仅在可信家庭/办公 Wi-Fi 上配对。不要宣称具备 TLS 或抗局域网窃听能力；后续若加入加密，应提升协议版本。

## 5. 配对：电脑发起，手持端确认

### 5.1 发起

`POST /folo/v1/pairings`

```json
{
  "protocol":"folotoy-codex-lan","version":1,"type":"pair.request",
  "requestId":"6f28a221-bb44-41a8-814c-5d9105cbbe21",
  "pcId":"cdca8c30-00e1-43c5-9182-d75976edbc29","pcName":"WORK-PC",
  "deviceId":"passport_aabbccddeeff","code":"382641",
  "secret":"<64个小写hex字符>","expiresIn":120
}
```

设备核对 deviceId，缓存请求，显示“WORK-PC 请求配对”、六位 code、确认/拒绝按键和倒计时。**必须等待用户在手持端明确按确认键；不能收到请求就批准。**首次应答必须为 200 或 202 且 `state="pending"`，即使已有配对也不能静默重用旧许可。电脑拒绝首次直接返回 approved 的实现。

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"pair.status","deviceId":"passport_aabbccddeeff","requestId":"6f28a221-bb44-41a8-814c-5d9105cbbe21","state":"pending"}
```

以该请求 secret 为应答 body 签名。待确认 key 仅保存在 RAM；不覆盖已配对记录。限制同时最多一个待确认请求；其他请求可返回 409。对相同 requestId 的重复发起应返回相同 pending，不能重复弹窗。

### 5.2 轮询

电脑每秒发送（GET 请求按第 4 节签名）：

```text
GET /folo/v1/pairings/<requestId>?pcId=<pcId>
```

返回同样的 pair.status，state 可以是 pending / approved / rejected / expired。所有身份字段需与请求一致。

用户明确按确认后，设备先可靠保存 `pcId + pcName + pairingId + secret`，再返回：

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"pair.status","deviceId":"passport_aabbccddeeff","requestId":"6f28a221-bb44-41a8-814c-5d9105cbbe21","state":"approved","pairingId":"6f28a221-bb44-41a8-814c-5d9105cbbe21"}
```

**pairingId 固定等于本次 requestId。**用户拒绝返回 rejected。设备按本地单调时钟从收到请求起 120 秒过期；过期清除 RAM secret。电脑也有独立 120 秒上限；超时/取消/拒绝都不得启动同步。

电脑只在收到有效签名的 approved 后，持久化并启动同步。Windows 密钥使用当前用户 DPAPI 加密保存在 `data/handhelds.json`；不是 Codex 账号凭证。服务重启读取已有配对，自动同步，无需再次确认。复制目录到另一 Windows 用户后解密失败会停止同步并显示错误。

### 5.3 取消

```text
DELETE /folo/v1/pairings/<requestId>?pcId=<pcId>
```

按该待配对 secret 验签后，清除对应待确认请求。应答可以用 pair.status 的 `state="expired"`。只取消尚未批准的请求，不应删除已配对电脑。电脑会尽力发送取消，设备自己的 120 秒过期仍必需。

不持久保存长期 pending；设备重启时 pending 消失。设备支持在设置中删除某台电脑配对，删除后立即拒绝该电脑 challenge / sync。

## 6. 同步：一次性挑战 + 已确认快照

每一包同步前电脑先请求 challenge。这样设备不需要每 3 秒写一次 NVS 的 sequence，设备/电脑重启后也能阻止旧报文重放。

### 6.1 获取挑战

```text
GET /folo/v1/challenge?pairingId=<pairingId>&pcId=<pcId>&requestNonce=<32个小写hex字符>
```

电脑为每个 challenge 请求生成新的 16 bytes 随机 requestNonce。设备查找已批准配对，按已保存 secret 验证 GET 签名；不存在/已撤销返回 401/403。然后用硬件随机数生成 32 bytes nonce（64 小写 hex），按**设备单调时钟**保存最多 15 秒，并原样回显本次 requestNonce：

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"sync.challenge","deviceId":"passport_aabbccddeeff","pairingId":"6f28a221-bb44-41a8-814c-5d9105cbbe21","requestNonce":"<请求中的32个小写hex字符>","nonce":"<64个小写hex字符>","validForMs":15000}
```

应答用配对 secret 签名。每个配对最多保留一个未消费 nonce，新 nonce 替换旧 nonce。重启清除所有 nonce；不要复用伪随机固定种子。电脑核对 challenge 签名、设备身份及 requestNonce 后才发送任务数据；旧的签名 challenge 不可用于回应新请求。requestNonce 与后续 sync 使用的 nonce 长度不同，勿混用。

### 6.2 推送快照

`POST /folo/v1/sync`，body 最大 **16384 UTF-8 bytes**（不含 HTTP headers）：

```json
{
  "protocol":"folotoy-codex-lan","version":1,"type":"sync.snapshot",
  "pcId":"cdca8c30-00e1-43c5-9182-d75976edbc29",
  "deviceId":"passport_aabbccddeeff","pairingId":"6f28a221-bb44-41a8-814c-5d9105cbbe21",
  "packetId":"0cb863d5-1a20-4908-975c-648477f44021",
  "nonce":"<challenge中的64字符nonce>","sentAt":1796600000000,"expiresInMs":15000,
  "snapshot":{
    "generatedAt":1796600000000,"sourceSequence":1234,
    "counts":{"total":122,"running":1,"waiting":0},
    "selectionMissing":false,
    "privacy":{"includeText":true,"includePaths":false,"includeOutputs":false},
    "tasks":[{
      "id":"thread-id","title":"开发手持设备配对功能","status":"RUNNING","rawStatus":"RUNNING",
      "statusBasis":"turn.started","updatedAt":1796600000000,"ageSeconds":1,"stale":false,
      "turnId":"turn-id","model":"gpt-6.1-sol","reasoningEffort":"high",
      "progress":"已经完成发现和配对逻辑，正在验证断线恢复。",
      "tool":{"type":"command","name":"command.completed","status":"COMPLETED","exitCode":0},
      "elapsedSeconds":36,"tokens":123456,
      "usage":{"input":100000,"cached":80000,"cacheWrite":0,"output":23456,"reasoning":3000,"total":123456}
    }]
  }
}
```

该示例展示协议结构，不是声称此时有这些数值。电脑“手持设备 → 同步数据预览”显示真实 snapshot。

设备处理顺序：

1. 检查长度，按 pairingId / pcId 找到配对 secret，核对 deviceId。
2. 对**原始 HTTP body**验 HMAC，失败不更新 UI、不消费 nonce。
3. 检查 nonce 属于该配对、未过期且未使用；原子消费 nonce，拒绝重放。nonce 校验不能只看 sentAt。
4. 验证 JSON schema 及版本。未知新增字段可忽略，必需身份字段缺失应拒绝。
5. 把必要字段拷贝到应用自身模型，异步通知 UI 更新，网络回调不能直接访问 LVGL。
6. 存储本地单调接收时间 + expiresInMs；返回签名 ACK。

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"sync.ack","deviceId":"passport_aabbccddeeff","pairingId":"6f28a221-bb44-41a8-814c-5d9105cbbe21","packetId":"0cb863d5-1a20-4908-975c-648477f44021","accepted":true}
```

ACK 表示接收并验证有效，不能据此认定液晶已实际完成刷新。电脑校验 ACK 签名及 packetId/deviceId/pairingId 后才显示“同步中”。未确认包不累计成功次数。

这是**全量当前快照替换**，不是增量事件日志。每包覆盖之前显示的任务列表，按任务 id 保持设备当前选中项；项目移出快照时清理旧项。tasks 可以为空；不能崩溃或保留成“仍在运行”。默认最多 4 个任务，可调 1–8。超过预算时裁减文本/任务并标记 snapshot.truncated=true。单个 code point 截断在序列化前完成，不裁剪已编码 UTF-8 bytes。

默认每 3 秒一包，可调 2–60 秒。电脑同步失败按 2 倍退避，最长 30 秒；每次新尝试重新获取 challenge 和 packetId，只发送最新快照，不回放旧快照。每台设备独立处理，一台离线不阻止其他设备。

若设备 HTTP server 只处理串行请求，按顺序处理 challenge → sync 即可；不要在 challenge HTTP handler 里等待下一包。

## 7. 数据解释与手持显示建议

- status：`RUNNING / WAITING / COMPLETED / FAILED / INTERRUPTED / IDLE / UNKNOWN`，与本地 Monitor 统一。
- WAITING：源记录明确表明等待输入或审批；没有证据不推断为等待。
- rawStatus：源证据在老化处理前的状态。电脑优先采用明确的最新轮次/审批事件及轮次表，再使用会话状态；会话元信息更新时间不会覆盖轮次状态证据。无近期活动的运行/等待状态会被投影为 UNKNOWN，counts.running/waiting 同样使用老化处理后的状态。
- stale / ageSeconds：源会话本地活动年龄，表示源数据新旧，不是网络连接年龄。已完成旧会话 stale=true 仍然可以显示“已完成（历史）”。
- **网络数据超时**：距最后有效接收时间超过 expiresInMs，设备应显示“电脑离线 / 数据过期”。即使最后 status=RUNNING，也不能一直显示实时进行中。
- generatedAt / sentAt / updatedAt：Unix 毫秒，用于展示；无 SNTP 时依靠接收单调时间进行过期判断。
- sourceSequence：PC 监控数据库高水位，可能在重建数据库后降低；不作为认证序号或设备去重的唯一依据。
- elapsedSeconds：源轮次耗时，无记录为 null；不是剩余时间。
- progress：最近一条可见助手消息快照，最多 500 字符；不是模型内部思考、不是逐 Token 流。
- tool：最新命令/工具摘要。工具 COMPLETED 不代表任务 COMPLETED。
- tokens 与 usage 为已有记录的累计数，不是费用；cached 是 input 的子集，reasoning 是 output 统计口径中的字段，不要再次相加计费。
- selectionMissing=true：电脑固定关注的会话当前不存在，tasks=[]，显示“指定会话暂无记录”。
- privacy.includeText=false：任务名改为 Codex + 任务 ID 前缀，progress 清空。
- 不发送独立的本地路径字段、命令正文、完整工具输出、全部数据库、登录令牌、内部 reasoning 内容。标题和助手进展属于自由文本，可能包含用户写入的路径或业务信息；脱敏是尽力识别，关闭 includeText 可停止传送这两项文本。
- 中文动态文本需要手持端明确实现 UTF-8 和字库覆盖；不能把编译成功视为中文显示通过。特别处理长任务名、null、空列表及字体不支持字符。

建议手持页：任务概览、最新进展、用量、连接与配对；上下选择任务，OK 切页，长按进入配对管理。该交互仅作建议，由手持端窗口决定。

## 8. 解除配对

电脑先删除本地授权并停止同步，再尽力通知设备。

先按旧配对执行 challenge，再：`POST /folo/v1/unpair`

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"pair.revoke","pcId":"<pcId>","deviceId":"<deviceId>","pairingId":"<pairingId>","nonce":"<nonce>","packetId":"<UUID>"}
```

按第 6 节同样验签和消费 nonce。设备用**旧 secret**签名应答，再删除已存配对：

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"pair.revoked","deviceId":"<deviceId>","pairingId":"<pairingId>","packetId":"<UUID>"}
```

设备离线或没应答时，电脑本地解除仍然成功，显示需要在手持端删除电脑；不保证双方远程同时删除。设备应始终提供按键本地解除入口。

## 9. 手持端所需端点汇总

| 方法 | 路径 | 要求 |
|---|---|---|
| UDP | :41234 | discovery.request → response 回发来源 |
| POST | /folo/v1/pairings | 发起确认，立即 pending |
| GET | /folo/v1/pairings/:requestId?pcId=... | 查询确认结果，签名 |
| DELETE | /folo/v1/pairings/:requestId?pcId=... | 取消 pending，签名 |
| GET | /folo/v1/challenge?pairingId=...&pcId=...&requestNonce=... | 已配对认证，回显 requestNonce，生成一次性 nonce |
| POST | /folo/v1/sync | nonce + HMAC 校验，全量快照 |
| POST | /folo/v1/unpair | nonce + HMAC 校验，撤销配对 |

## 10. 电脑端本地管理 API（供 PC 集成，不开放给设备）

延用 `PROTOCOL.md` 本机访问密钥和响应信封：

- GET /api/v1/handhelds：网卡、发现列表、配对请求、配对设备、同步结果；不含 secret。
- POST /api/v1/handhelds/scan：开始异步扫描；GET 状态中的 scanning=true，约 3.5 秒结束。
- POST /api/v1/handhelds/pair：`{"deviceId":"..."}`；返回请求号、确认码和截止时间。
- POST /api/v1/handhelds/cancel：`{"requestId":"UUID"}`。
- POST /api/v1/handhelds/pause：`{"deviceId":"...","paused":true}`。
- POST /api/v1/handhelds/unpair：`{"deviceId":"..."}`；返回 localRevoked / remoteRevoked。
- PUT /api/v1/handhelds/settings：完整设置 `{enabled,includeText,intervalMs,taskLimit,sessionId}`。
- GET /api/v1/handhelds/preview：将发送的真实 snapshot，不含密钥。
- GET /api/v1/handhelds/protocol：本文件正文。

## 11. 联调步骤与验收

1. 手持端先实现 UDP 发现和 HTTP pending/approve/reject；电脑点击扫描能看到稳定设备 ID。
2. 电脑发起，手持端弹出电脑名和同一确认码；不按键时 PC 不配对、不发送 sync。
3. 按拒绝后 PC 显示拒绝；120 秒未操作显示超时；取消时设备撤掉请求。
4. 按确认并保存 NVS，PC 随后收到 signed approved，开始 challenge + sync；双方显示对应任务。
5. 收到 malformed/过大 JSON、错误 HMAC、旧 nonce 或错误身份时拒绝，原有 UI 不被注入数据。
6. 断 Wi-Fi、停止 PC 服务、设备重启、PC 重启、设备 DHCP 改地址后，验证失效显示和恢复。
7. 电脑暂停/关闭同步会停止后续发送，手持端按 TTL 过期；已在途的一包可能在操作前已接收。
8. 两台设备之一离线，不影响另一台；解除后不再发送；设备上删除后 PC 应显示认证失败。
9. 在真实 240×320 屏幕验证中文、长文本、任务切换、电池栏和网络时间未知时的过期判断。

电脑自动测试使用进程内模拟手持端验证 UDP、HTTP 签名、批准/拒绝/取消、同步 ACK、重放和重启恢复；不等于真实 ESP32 固件或硬件验收。另一个窗口完成固件后应再做实机全链路联调。
