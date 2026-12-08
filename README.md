# Codex Pocket Dashboard

[![English](https://img.shields.io/badge/README-English-2563eb)](README.md) [![简体中文](https://img.shields.io/badge/README-简体中文-16a34a)](README.zh-CN.md)

Keep Codex progress within reach. The desktop client reads local task records, while
AI Passport shows task status, the latest progress, and counts of running tasks and
tasks needing attention. Both connect over the same local network, without MQTT.

This repository contains the **Windows desktop client** and the matching **AI Passport
handheld firmware**. They provide local monitoring; they do not replace Codex or approve
or execute tasks from the card. No Codex account credentials are required.

![Interface render with sample data](docs/images/page-0.png)

## Download and get started

Download the files from [Releases](https://github.com/Nuozhihui/codex-monitor-passport/releases/latest):

| File | Purpose |
| --- | --- |
| `CodexMonitor-win-x64.zip` | Portable client for Windows 10/11 x64, including the Node runtime; no development dependencies required |
| `AI-Passport-handheld-1.3.0.zip` | Full and application-only firmware, manifest, flashing instructions, and checksums |
| `codex-handheld-1.3.0-full.bin` | Standalone full firmware; flash at `0x0` for a first installation and verify with the matching `.sha256` file |
| `SHA256SUMS.txt` | SHA-256 checksums for the release files |

1. **Fully extract** the desktop ZIP into a writable folder, then double-click
   `启动监控客户端.cmd` (Start Monitor Client).
2. On first startup, scan the card's hotspot QR code with your phone and join the
   hotspot. Stay connected if the phone warns that there is no internet access.
3. Press Down on the card to switch QR codes. On your phone, open
   `http://192.168.4.1/`, enter the name and password of the **2.4 GHz Wi-Fi network**
   used by your computer, and submit. When the card shows a successful connection
   and its LAN IP address, press Confirm to finish. If setup fails, rejoin the card's
   hotspot and retry. To change networks, hold Confirm → Settings (`设置`) →
   Connect Wi-Fi (`连接 Wi-Fi`).
4. Open Handheld Devices (`手持设备`) in the desktop client, scan, and request pairing.
   Check the computer name and six-digit code, then press Confirm on the card to approve.
5. Use Up/Down to select a task, Confirm to switch pages, and double-click Confirm to
   return home. Hold Confirm to enter or leave Settings. After the screen turns off,
   the first button press only wakes it.

Read the [firmware instructions (Chinese)](docs/firmware.md) before flashing: full
and application-only images use different offsets. More details are in the
[getting-started guide (Chinese)](docs/getting-started.md).

## Visual tour

These illustrations are rendered from the actual interface code using sample data.
They are not photographs of a device. The current application interface is in Chinese.

| Tasks and status | Progress and usage |
| --- | --- |
| ![Home and task list](docs/images/gallery/01-overview.png) | ![Progress and usage details](docs/images/gallery/02-details.png) |

| Network setup and physical confirmation | Appearance and settings |
| --- | --- |
| ![Computer-initiated pairing confirmed on the card](docs/images/gallery/03-pairing.png) | ![Dark and light settings](docs/images/gallery/04-settings.png) |

## What you can see

- **Desktop:** sessions and history, live events, command output, file differences,
  token usage, system resources, and collection status.
- **Handheld:** status and the latest progress first; task lists, tools, usage,
  network information, and sync details on separate pages.
- **Data freshness:** expired data is marked as stale and unavailable values remain
  unknown. A finished tool does not imply a finished task.
- **Everyday settings:** silent and dark by default, with volume, light/dark appearance,
  brightness, and screen timeout controls. Network connectivity remains active when
  the screen turns off.

## Repository layout

```text
desktop/                    Desktop source, launch scripts, lockfile, and tests
handheld/                   Handheld app, BSP, fonts, build and validation tools
docs/                       Setup, firmware, compatibility, validation, and notices
release/                    Release documentation; binaries live in GitHub Releases
docs/desktop-ci.example.yml  Optional Windows CI example; not enabled automatically
```

Suite **v1.3.0** contains desktop client **1.0.0** and handheld firmware **1.3.0**.
The desktop client sends LAN v1. Handheld capability negotiation is an optional
extension; the desktop client does not yet automatically adapt to future protocol versions.

## Development and validation

The desktop client requires Windows, Node.js 24, and pnpm 10:

```powershell
cd desktop
pnpm install --frozen-lockfile
pnpm run build
pnpm test
pnpm run package
```

The handheld uses ESP-IDF 5.5.3. Run its tools from an activated environment; see the
[handheld guide (Chinese)](handheld/README.md). Protocol documentation covers
[LAN v1 (Chinese)](desktop/HANDHELD_PROTOCOL.md) and the
[compatibility extensions (English)](docs/handheld-compatibility.md).

Completed checks and remaining limitations are recorded in
[validation notes (Chinese)](docs/validation.md). A successful build does not establish
that every hardware feature has been accepted on a physical device.

## Privacy and licensing

The desktop dashboard binds only to `127.0.0.1`. LAN synchronization starts after
physical pairing confirmation; title and progress sharing can be disabled.
LAN v1 verifies signatures but **does not encrypt traffic**. Use it on a trusted local
network. Public source and release packages exclude personal databases, task records,
Wi-Fi credentials, pairing secrets, and publisher authorization.

Handheld hardware support is based on
[FoloToy AI Passport](https://github.com/FoloToy/ai-passport), branch
`demo/claude-buddy-port`. That upstream link is attribution, not this release's source.
Font and dependency licenses are documented in the
[third-party notices (Chinese)](docs/third-party.md). No additional repository-wide
open-source license has been declared; public source availability is not itself a
license grant. Third-party components retain their original licenses.
