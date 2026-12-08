# 固件下载与写入

从本仓库 Releases 下载 `AI-Passport-handheld-1.3.0.zip`，解压后先核对 `SHA256SUMS.txt`。
只需完整镜像时，可直接下载 [`codex-handheld-1.3.0-full.bin`](https://github.com/Nuozhihui/codex-monitor-passport/releases/download/v1.3.0/codex-handheld-1.3.0-full.bin)
及同名 `.sha256`；该单文件与固件包内完整镜像字节一致。
适用设备为本项目的 FoloToy AI Passport，ESP32-C3、8 MB Flash；其他型号不可直接写入。

| 文件 | 起始地址 | 用途 |
| --- | --- | --- |
| `FoloToy-AI-Passport-full.bin` | `0x0` | 完整镜像，首次安装／完整刷新 |
| `FoloToy-AI-Passport.bin` | `0x10000` | 应用镜像，只适用于已验证兼容的分区和 bootloader |

**完整镜像的填充范围可能重置已有设置和配对；app-only 绝不能写到 `0x0`。**
保留设置升级前，应核对设备上的 bootloader／分区表与包内组件一致。不要常规执行整片擦除。

安装 esptool 后，使用已确认的设备串口：

```powershell
# 将 PORT 替换为经设备管理器核实的 AI Passport 串口。
python -m esptool --chip esp32c3 --port PORT write_flash 0x0 FoloToy-AI-Passport-full.bin
```

不同 esptool 大版本可能使用 `write-flash` 拼写，先查看所安装版本的 `--help`。
本项目开发验证使用 ESP-IDF 5.5.3 内的 esptool 4.x。写入后核对哈希校验和启动版本。

版本：`codex-handheld-1.3.0`。完整镜像 SHA-256：

```text
1722aaeb1d48029fe94f258e25502825196d800bd502b00b28bbe1c7f2fa3134
```

镜像为同一份已校验的 1.3.0，打包整理未改变固件。包内 `manifest.json` 保留原始镜像和匹配 ELF
身份；ELF/MAP 调试文件保留在本地，不包含在公开下载包中。
