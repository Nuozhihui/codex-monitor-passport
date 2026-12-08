# 社区页面资料

目标玩法：Codex 随身看板；FoloToy 项目 ID `3147`，slug `codex-10`。
固件保持 `codex-handheld-1.3.0`，本次整理源码、客户端分发与上手文档。

## 源码仓库字段

https://github.com/Nuozhihui/codex-monitor-passport

## 中文简介

将 Codex 任务进展放到手边。电脑客户端读取本机任务记录，与同一局域网的 AI Passport 配对后，
卡片显示当前状态、最新进展、运行数和待处理数，用按键切换任务与详情。过期数据会明确提示，
还可选择深浅外观、提示音和熄屏时间，减少等待期间反复切回电脑窗口。
需要配套 Windows 客户端，卡片配对确认不代替 Codex 任务审批。

## 中文使用方法

1. 从[下载页](https://github.com/Nuozhihui/codex-monitor-passport/releases/latest)获取 `CodexMonitor-win-x64.zip`，完整解压，双击“启动监控客户端.cmd”；电脑与卡片使用同一局域网。
2. 首次开机扫描卡片热点二维码，手机确认加入并保持无互联网连接；换网时长按确认→设置→连接 Wi-Fi。
3. 按下键切换二维码，手机打开 `http://192.168.4.1/`，输入电脑所在的 2.4 GHz Wi-Fi 名称与密码并提交。显示已联网和局域网 IP 后按确认完成；失败重新加入热点重试。
4. 电脑打开“手持设备”扫描并请求配对；核对电脑名和六位码，卡片确认同意、下键拒绝。同步后即可看状态与进展。
5. 上／下选任务，确认切页，双击确认回主页；长按确认进入／退出设置，熄屏后首次按键仅唤醒。关闭电脑窗口后仍可从托盘恢复，右键退出客户端停止监控。

## 独立更新日志

- 新增配套 Windows 客户端便携包与统一 GitHub 下载入口，无需安装开发依赖。
- 整理电脑端、手持端源码、协议、固件刷写说明和校验文件。
- 使用方法补齐客户端下载、启动、配网、配对及退出步骤；简介与更新日志独立维护。
- 手持固件保持 1.3.0，本次未改动固件功能。

## 下载链接

- [Windows x64 客户端](https://github.com/Nuozhihui/codex-monitor-passport/releases/download/v1.3.0/CodexMonitor-win-x64.zip)
- [手持端固件包](https://github.com/Nuozhihui/codex-monitor-passport/releases/download/v1.3.0/AI-Passport-handheld-1.3.0.zip)
- [校验文件](https://github.com/Nuozhihui/codex-monitor-passport/releases/download/v1.3.0/SHA256SUMS.txt)

社区服务器上的实际生效状态以发布助手查询结果为准；本文件是可审阅的资料，不代表已修改社区页面。
