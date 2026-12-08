# Codex Monitor 电脑客户端

本地读取 Codex 会话、进展、工具记录、文件变化与用量，并向已确认配对的 AI Passport 同步受限快照。
不负责启动 Codex，不读取 Codex `auth.json`，不会在卡片端代为批准任务。

直接使用请下载仓库 Releases 中的 `CodexMonitor-win-x64.zip`，完整解压后运行
`启动监控客户端.cmd`。内置 Node 运行时，无需安装 pnpm；默认面板是 `http://127.0.0.1:3210`。
双击 `停止监控服务.cmd` 停止监控；关闭浏览器窗口后仍可通过托盘恢复。

需要手持端时请读 [首次上手](../docs/getting-started.md)。
源代码开发需要 Windows 10/11、Node.js 24 和 pnpm 10：

```powershell
pnpm install --frozen-lockfile
pnpm run build
pnpm test
pnpm start
pnpm run package
```

便携包生成在 `releases/CodexMonitor-win-x64.zip`。运行数据保存于 `data/`，不提交此目录。
可使用 `MONITOR_CODEX_HOME`、`MONITOR_DATA_DIR` 和 `MONITOR_PORT` 指定本地位置和端口；
访问密钥和设备配对信息属于本机私有运行数据。

本机 API 见 [PROTOCOL.md](PROTOCOL.md)，局域网设备协议见 [HANDHELD_PROTOCOL.md](HANDHELD_PROTOCOL.md)。
当前客户端实现 LAN v1；设备能力扩展见 [兼容说明](../docs/handheld-compatibility.zh_CN.md)，
该电脑端尚未实现未来主版本的自动协商或按能力裁减。
