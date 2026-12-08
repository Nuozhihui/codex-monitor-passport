# Project conventions

This repository publishes the Windows Codex Monitor and matching AI Passport LAN handheld.
`desktop/` and `handheld/` are source; distributable binaries belong to GitHub Releases.

- Keep personal runtime databases, settings, logs, Wi-Fi/pairing data, access tokens,
  publisher credentials and local toolchains out of Git and downloadable packages.
- Keep existing third-party notices and font licenses. No repository-wide license is declared.
- Desktop: Node 24, pnpm 10, `pnpm run build`, `pnpm test`; package without private `data/`.
- Handheld: ESP-IDF 5.5.3, ESP32-C3 8MB, no PSRAM. Use existing BSP pins. Preserve
  raw-byte HMAC, exact request-target signatures, nonce expiry and physical pairing confirmation.
- Firmware callbacks do not access LVGL. Lock application state before LVGL, never reverse.
  Bound UTF-8, JSON/model/queue size and UI memory. Test protocol changes in host and cross-client tests.
- Never infer device acceptance from builds. Flash only with authorization to the verified device/artifact;
  distinguish complete `0x0` images from app-only `0x10000` updates and preserve NVS when requested.
- Documentation must distinguish implemented behavior, automatic tests and actual device observations.
