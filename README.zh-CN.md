# Codex 随身看板

[![English](https://img.shields.io/badge/README-English-2563eb)](README.md) [![简体中文](https://img.shields.io/badge/README-简体中文-16a34a)](README.zh-CN.md)

将电脑上的 Codex 进展放到手边：电脑客户端读取本地任务记录，AI Passport 显示任务状态、
最新进展、运行与待处理数量。两个端通过同一局域网配对同步，不需要 MQTT。

本仓库包含配套的 **Windows 电脑客户端** 与 **AI Passport 手持端**。它们是本地观测工具，
不替代 Codex，也不在卡片上审批或执行电脑任务。无需输入 Codex 账号密钥。

![界面渲染示意，使用示例数据](docs/images/page-0.png)

## 下载与开始

在 [Releases 下载页](https://github.com/Nuozhihui/codex-monitor-passport/releases/latest) 下载：

| 文件 | 用途 |
| --- | --- |
| `CodexMonitor-win-x64.zip` | Windows 10/11 x64 便携客户端，含 Node 运行时，无需安装开发依赖 |
| `AI-Passport-handheld-1.3.0.zip` | 完整固件、app-only 固件、清单、刷写说明与校验值 |
| `codex-handheld-1.3.0-full.bin` | 完整固件单文件，首次安装时从 `0x0` 写入；配套 `.sha256` 用于校验 |
| `SHA256SUMS.txt` | 下载文件 SHA-256 校验值 |

1. 将电脑客户端 ZIP **完整解压**到可写目录，双击 `启动监控客户端.cmd`。
2. 首次开机的卡片显示热点二维码。手机扫码加入，提示无互联网时保持连接。
3. 卡片按下键切换二维码，手机打开 `http://192.168.4.1/`，填写电脑所在的 **2.4 GHz Wi-Fi** 并提交。
   显示已联网及局域网 IP 后按确认完成；失败则重新加入卡片热点重试。换网用长按确认→设置→连接 Wi-Fi。
4. 电脑页面打开“手持设备”，扫描并请求配对；核对电脑名与六位码，在卡片按确认同意。
5. 上／下选任务，确认切页，双击确认回主页；长按确认进入／退出设置。熄屏后首次按键仅唤醒。

刷写前请读 [固件使用说明](docs/firmware.md)；完整镜像和 app-only 的起始地址不同。
更多操作见 [上手指南](docs/getting-started.md)。

## 图文预览

以下为实际界面源码渲染的示意，使用示例数据，非实机照片。

| 任务与状态 | 进展与用量 |
| --- | --- |
| ![主页和任务列表](docs/images/gallery/01-overview.png) | ![进展和用量详情](docs/images/gallery/02-details.png) |

| 配网与实体确认 | 深浅外观和设置 |
| --- | --- |
| ![电脑发起、卡片确认的配对流程](docs/images/gallery/03-pairing.png) | ![深色与浅色设置](docs/images/gallery/04-settings.png) |

## 能看到什么

- **电脑端**：会话与历史、实时事件、命令输出、文件差异、Token、系统资源和采集状态。
- **手持端**：状态与最新进展优先；次要信息分为任务列表、工具、用量、网络和同步详情。
- **可辨的新旧数据**：超时标为过期；未知字段显示未知，工具结束不等于任务结束。
- **便捷设置**：默认静音、深色，支持音量、深浅外观、亮度与熄屏时间；熄屏仍保留网络。

## 仓库结构

```text
desktop/         电脑客户端源码、启动脚本、锁文件与测试
handheld/        手持端应用、BSP、字库、构建与验证工具
docs/            上手、固件、协议兼容、验证及许可说明
release/         发布包说明（大文件在 Releases，不入 Git 历史）
docs/desktop-ci.example.yml  可选 Windows CI 示例（未自动启用）
```

统一套件版本 **v1.3.0**：电脑客户端 **1.0.0**，手持固件 **1.3.0**。
电脑端仍发送 LAN v1；手持端能力协商是可选扩展，不声称电脑端已实现未来版本的自动适配。

## 开发与验证

电脑端需要 Windows、Node.js 24、pnpm 10：

```powershell
cd desktop
pnpm install --frozen-lockfile
pnpm run build
pnpm test
pnpm run package
```

手持端使用 ESP-IDF 5.5.3；请先在已激活的环境运行，详见 [手持端说明](handheld/README.md)。
跨端协议参见 [LAN v1](desktop/HANDHELD_PROTOCOL.md) 与 [兼容扩展](docs/handheld-compatibility.zh_CN.md)。
实际完成的检查及限制在 [验证记录](docs/validation.md)，不把构建通过当成所有硬件功能已验收。

## 隐私与许可

电脑面板仅绑定 `127.0.0.1`。同网同步只在实体确认配对后开始；可关闭标题与进展同步。
LAN v1 使用签名校验，**不加密传输**，请在可信局域网使用。公共仓库与发布包不包含个人
数据库、任务记录、Wi-Fi 凭据、配对密钥或发布授权。

手持端基于 [FoloToy AI Passport](https://github.com/FoloToy/ai-passport)
`demo/claude-buddy-port` 的硬件支持；该上游链接仅用于归属说明。
字体和依赖的许可见 [第三方说明](docs/third-party.md)。本项目未另外声明统一开源许可证，
公开源码本身不代替许可授权；第三方代码仍按其原许可证执行。
