# 第三方与许可证

- 手持端硬件支持基于 FoloToy `ai-passport`，基线分支 `demo/claude-buddy-port`，
  commit `9f5e2a43b7f8da9dda119174f0286ca8f2485795`。保留来源说明与原始 `handheld/NOTICE`。
- 手持端思源黑体及生成字库保留 SIL OFL：`handheld/assets/fonts/OFL.txt`，
  来源及生成方法在 `handheld/assets/README.zh_CN.md`。
- ESP-IDF 与组件按 `handheld/dependencies.lock`、`components/bsp/idf_component.yml` 获取，
  各自许可证由上游组件保留；未将开发工具链上传。
- 电脑端 Node.js 和依赖许可保存在便携包的 `licenses/` 与 `THIRD_PARTY_NOTICE.json`。
  源码锁定依赖在 `desktop/pnpm-lock.yaml`。Node.js 运行时许可在 `desktop/licenses/NODE_LICENSE.txt`。
- 本仓库新增应用代码暂未声明统一开源许可证；不将第三方的 MIT/OFL 声明错误地套用于全部代码。
