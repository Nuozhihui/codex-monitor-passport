# AI Passport 手持端 1.3.0

显示局域网电脑客户端同步的 Codex 任务；主页突出状态与最新进展，其余信息按页查看。
使用与配网见 [上手指南](../docs/getting-started.md)，烧录见 [固件说明](../docs/firmware.md)。

开发目标：ESP32-C3、8 MB Flash、无 PSRAM；ESP-IDF 5.5.3、LVGL 9.5.0。
应用位于 `main/main.c` 与 `main/monitor/`，硬件引脚唯一来源为 `components/bsp/include/bsp_pins.h`。
未保留无关的历史 Buddy BLE 应用，不改变 LAN 版本与配对 NVS 布局。

## 构建

激活 ESP-IDF 5.5.3 后：

```powershell
./tools/build-monitor.ps1 -Package
```

脚本使用当前 `IDF_PATH` 和已激活的工具链，不假定开发机磁盘路径；隔离配置位于
`build-validated/sdkconfig`，来自已提交的 `sdkconfig.defaults`，不覆盖用户根目录配置。
Windows 路径较长时可先自行映射短盘符，再从短路径构建。

## 主机检查

Windows 主机 C 测试需要 Visual Studio 的 x64 Native Tools 环境和 CMake；其余检查需要 Python、Node。
先执行一次 ESP-IDF 构建以下载 managed_components，并给桌面端安装依赖：

```powershell
cd ../desktop
pnpm install --frozen-lockfile
cd ../handheld
npm install --prefix .tools/font-converter jsqr@1.4.0
./tools/validate.ps1 -StaticOnly
```

运行完整检查与镜像归档：`./tools/validate.ps1`。也可传 `-FirmwareOnly`。
验证脚本的默认电脑端路径为同仓库 `../desktop`，可用 `-PcRoot` 覆盖。
CMake 主机测试与字库、二维码渲染复用实际应用源码；原始固件与调试包身份见发布 manifest。

协议、兼容和签名约定见 `../desktop/HANDHELD_PROTOCOL.md` 与 `../docs/handheld-compatibility.zh_CN.md`。
未知新增普通字段可忽略，未知状态显示为 UNKNOWN；主版本或必需语义不兼容时拒绝，保持旧数据原 TTL。
认证、实体配对、签名和一次性挑战不得为“兼容”而跳过。按键回调不访问 LVGL；
应用 mutex 先于 LVGL 锁；界面更新集中于应用任务。

资源和第三方归属见 `assets/README.zh_CN.md` 与 `NOTICE`。实机验收范围见仓库 `docs/validation.md`。
