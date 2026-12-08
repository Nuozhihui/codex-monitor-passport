# 应用素材

[English](README.md)

`fonts/SourceHanSansSC-Regular.otf` 来自 Adobe 思源黑体简体中文 Regular：
https://github.com/adobe-fonts/source-han-sans/tree/release/OTF/SimplifiedChinese 。
字体许可证保存在 `fonts/OFL.txt`（SIL Open Font License）。

`fonts/monitor_font_16.c` 由 `lv_font_conv@1.5.3` 生成，16 像素、1 bpp、无压缩，
完整命令在 `tools/generate-monitor-font.ps1`。覆盖 ASCII、基本区全部 20,992 个汉字
U+4E00–U+9FFF、常见全角标点及脚本明确列出的标点。超高竖排符号 U+3031/U+3032
和声调符号 U+302A–U+302F 不在支持范围内。生成字形边界对应 20 像素行高，
未修改原始字体。Montserrat 14 提供可用后备字形；其余字符显示为 `?`，
应用模型仍保留原始数据。

主机测试逐一检查基本区汉字，并用 LVGL 9.5.0、实际生成字库和 32 KiB LVGL 内存池渲染页面。
实际液晶显示效果、对比度与其他 Unicode 字符仍须实机验收。

主页大数字使用 LVGL 内置 Montserrat 28，状态图标使用 Montserrat 14，中文正文仍为思源黑体 16。
