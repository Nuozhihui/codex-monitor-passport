$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
# Install lv_font_conv@1.5.3 in .tools/font-converter with the local package manager.
node .tools/font-converter/node_modules/lv_font_conv/lv_font_conv.js `
  --font assets/fonts/SourceHanSansSC-Regular.otf `
  --range 0x20-0x7e,0x3000-0x3029,0x3030,0x3033-0x303f,0x4e00-0x9fff,0xff01-0xff60 `
  --symbols '·—…' --size 16 --bpp 1 --format lvgl --no-compress `
  --lv-font-name monitor_font_16 --lv-include lvgl.h `
  --output assets/fonts/monitor_font_16.c
exit $LASTEXITCODE
