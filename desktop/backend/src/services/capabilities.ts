import type { Capability } from '../../../shared/types/Event';
export function capabilities():Capability[]{return [
  {key:'session',name:'会话与归档 / 模型 / 权限',state:'available',source:'JSONL + 本地只读 SQLite',note:'来源优先看 originator；缺少证据时 Unknown。历史数据库包含的会话可能没有对应 JSONL。'},
  {key:'live',name:'实时会话 / 消息 / 工具 / 命令',state:'partial',source:'JSONL 文件监听 + 增量游标',note:'展示记录已写入磁盘的可见内容；快照不代表逐 Token 流。未落盘事件无法获取。'},
  {key:'history',name:'全部本地历史 / 日志 / 项目 / 排队消息',state:'available',source:'动态只读数据库浏览',note:'按本机实际表和字段查询，含 Goals、子代理、记忆与附件；不等于全账户云端历史。'},
  {key:'files',name:'文件修改 / Diff / 历史',state:'partial',source:'fileChange 条目 / apply_patch / Git',note:'区分已完成工具修改、仅记录的补丁意图、项目级 Git 差异；未知的原文件版本不可还原。'},
  {key:'tokens',name:'Token / 缓存 / reasoning 用量 / 限额快照',state:'partial',source:'token_usage_record / token_count',note:'累计快照去重，下降不重复加回；归档数据库 tokens_used 单独展示，不混入趋势。历史初次快照只能归于记录日期。'},
  {key:'approval',name:'审批请求与等待',state:'partial',source:'明确审批事件 / request_user_input',note:'源记录未提供时无法确认等待原因；不批准、不拒绝。'},
  {key:'system',name:'CPU / 内存 / 磁盘 / 网络 / 进程树',state:'available',source:'Node OS + Windows CIM / 网络统计',note:'系统与进程级数据，无法可靠分摊到某个会话；仅纳入已识别的 Codex / VS Code 及其 node 子进程。'},
  {key:'gpu',name:'GPU / 显存',state:'partial',source:'Windows GPU 性能计数器',note:'可用时展示最忙引擎，显存暂未提供；计数器失败时明确显示未提供。'},
  {key:'extensions',name:'技能 / 插件 / 自动化 / 安全配置',state:'available',source:'本地明确允许的配置文件',note:'只读磁盘安装清单，不证明运行时已启用；auth.json、Cookie 和凭据文件不读取。'},
  {key:'appserver',name:'官方 App Server 辅助接入',state:'unverified',source:'JSON-RPC stdio 只读探测',note:'可在设置中实验 initialize + thread/list；不能据此声称附加到现有客户端或实时订阅已验证。'},
  {key:'cloud',name:'实时账单 / 云端全部历史 / 前台标签页',state:'unsupported',source:'无本地可靠只读来源',note:'不虚构费用、完成百分比、剩余时间或 UI 前台状态。'},
  {key:'reasoning',name:'模型未公开的内部思考链',state:'unsupported',source:'不采集',note:'reasoning 记录与加密内容不进入事件流，也不在数据库浏览中展示。'},
];}
