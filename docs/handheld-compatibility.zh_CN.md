# 手持端协议扩展约定（固件 1.3.0）

[English](handheld-compatibility.md)

这是手持端已实现、供电脑端后续接入的可选 LAN v1 扩展。现有电脑客户端无需修改便可继续
发现、实体确认配对、challenge、同步和解绑。本次只修改手持端与本仓库测试，不修改邻近电脑端。
基础协议仍以电脑端 `HANDHELD_PROTOCOL.md` 为准；原始字节 HMAC、请求目标签名、一次性挑战、
配对记录格式均保持。扩展不会自动理解任意未来主版本，也不下载执行客户端提供的代码或界面。

## 版本规则

| 内容 | 处理方式 |
| --- | --- |
| `version:1` 且无扩展字段 | 原版 v1；数据结构默认 1.0 |
| 增加普通 JSON 字段 | 在长度、深度、结构预算内忽略，模型只复制自身所需字段 |
| `schema:{major:1,minor:N}`，N 为 0–65535 整数 | 接收已知字段；minor 增长只能表示可选增量 |
| 新的非空任务状态，UTF-8 最多 64 bytes | 映射为 `UNKNOWN`，在原始状态记录保留，ACK 给出数量 |
| 缺失或 null 的可选模型／工具／用量 | 原有默认行为：未知值显示 `--`，不伪造统计 |
| `version` 不是 1 或 schema 主版本不是 1 | 拒绝快照，返回签名兼容错误 |
| 不认识的 `requiredFeatures` 项 | 拒绝整包，返回签名兼容错误，不能假装已执行必需语义 |
| 必需字段缺失、错误类型、重复键、非法 UTF-8、超预算 | 继续拒绝；兼容不降低认证及结构验证 |

`version` 是 wire 主版本，`schema` 是 v1 内快照的可选版本。不能在 `version:2` 下直接塞 v1
数据让旧设备猜；未来客户端必须有 v1 投影器。破坏性字段改名、单位／含义改变、加密算法变化、
增量同步，均须独立实现和协商。`requiredFeatures` 应用于本包，最多 16 项，每项 1–64 bytes；
省略或空数组表示只需基础 v1。当前值：

`snapshot.v1`、`text.utf8`、`privacy.includeText`、`usage.v1`、`tool.v1`、`status.unknown`、`capabilities.v1`。

## 发现及选择

旧发现请求保持 `version:1`。新客户端可发：

```json
{"protocol":"folotoy-codex-lan","version":2,"type":"discovery.request","supportedVersions":[2,1],"pcId":"<UUID>","nonce":"<32 lowercase hex>"}
```

`supportedVersions` 可省略；存在时必须为 1–8 个正整数（1–65535），且包含 1 才响应。
设备回应仍为旧客户端可读的 `version:1`，附加：

```json
{"supportedVersions":[1],"schema":{"major":1,"minor":0},"capabilitiesPath":"/folo/v1/capabilities"}
```

发现未认证，只作为提示。配对和同步必须使用双方共有且真正实现的版本；仍需核对设备身份、
签名与实体确认。`capabilitiesPath` 是固定的本设备相对路径，不是任意远程 URL。

## 已配对能力查询

```text
GET /folo/v1/capabilities?pairingId=<UUID>&pcId=<UUID>&requestNonce=<32 lowercase hex>
X-Folo-Signature: HMAC-SHA256(secret, exact "GET\n" + request_target)
```

返回 `device.capabilities`，带 v1 的 `protocol/version/deviceId`、`pairingId`、原样 `requestNonce`、
`firmware`、`supportedVersions`、`schema`、`features`、`taskFields`、`limits`、`syncMode:"full-snapshot"`、
`unknownFields:"ignore"`、`unknownStatus:"UNKNOWN"`，整个原始响应带 HMAC 签名。
客户端应验证响应身份、签名及本次随机 requestNonce，再使用这些限制。查询不创建、替换、消费
同步 nonce，不写 NVS；可在配对完成或重连后查询并缓存，固件改变时刷新。

原 `sync.challenge` 还附加完整 `capabilities` 对象；顶层原字段和签名方式保持。
旧客户端忽略新字段继续使用 challenge；新客户端每次 challenge 都可取得经过签名的当前能力。
同样必须验证原有的设备／配对身份、本次 requestNonce 和 nonce。

当前限制：body 16384 bytes、最多 8 个任务、JSON 深度 12、回复 2048 bytes、标题复制 400 bytes、
进展复制 2000 bytes、TTL 1000–180000 ms（整数）。`maxStructuralTokens:512` 是保守解析内存预算：
在字符串外出现的 `{`、`[`、`:`、`,` 数量之和不超过 512；忽略字段也计入。
客户端先选所需字段、裁减文本和任务，再编码／签名，超限时标记原有 `snapshot.truncated`。
未知新增状态只影响对应任务，不能据此推断等待、完成或触发提示音。

## 快照扩展与失败恢复

可在原同步包顶层添加：

```json
{"schema":{"major":1,"minor":2},"requiredFeatures":["snapshot.v1","status.unknown"]}
```

保持全部原必需字段。成功 ACK 仍有 `accepted:true` 和原身份字段，附加 `unknownStatuses`。
不支持的版本／数据主版本／必需功能在完成原认证并消费 nonce 后返回 HTTP409：

```json
{"protocol":"folotoy-codex-lan","version":1,"type":"protocol.error","deviceId":"<id>","error":"unsupported_feature","supportedVersions":[1],"schema":{"major":1,"minor":0},"capabilitiesPath":"/folo/v1/capabilities","unsupportedFeature":"delta.v2","snapshotPreserved":true}
```

`error` 还可为 `unsupported_version` 或 `unsupported_schema`，已知密钥的回复仍签名。
旧客户端将 HTTP409 视为失败并退避。新客户端验证错误签名后，可移除可选扩展并重新投影为 v1；
真正必需且不支持的功能应显示需升级／不兼容，不能悄悄删除其要求。再次发送必须获取新的 challenge。
不要重放旧快照或重用 nonce。错误不更新最后有效接收时间、不延长 TTL，原数据到期照常失效。
设备主页显示兼容提示，“同步详情”第三页可查看原因。下一次有效快照会清除兼容错误。

`sourceSequence` 仍是来源数据库高水位，重建可下降，不作为认证序号；设备依靠 nonce 防重放。
不要为了兼容而将旧高水位当作实时内容，也不要因客户端升级要求重新配对或覆盖 `peers_v1`。

## 客户端后续接入顺序

1. 保留 v1 投影器；发现时公布支持版本，缺失能力描述的旧设备按原 v1 上限工作。
2. 配对后从已验签 challenge 或能力 GET 取描述，使用字段交集及双方限制的较小值。
3. 可选内容按需投影；同主版本增加 minor，真正依赖新语义才写 requiredFeatures。
4. 校验 ACK；失败按既有退避，版本不相容时停止不兼容功能并提示用户。

本仓库验证包含旧电脑端真实 discovery/pair schema 与请求／签名函数、未知字段／状态／minor、
版本和必需功能拒绝、旧数据与 TTL 保留、能力查询不扰动 nonce、结构预算及八任务回归。
当前电脑端尚未实现自动按能力裁减；设备端已可返回描述，文档是下一步对接约定。
