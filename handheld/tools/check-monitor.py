"""Focused static checks for the LAN application and its generated font."""
from pathlib import Path
import re
import subprocess
root=Path(__file__).resolve().parent.parent
subprocess.run(['git','diff','--check'],cwd=root,check=True)
cm=(root/'main/CMakeLists.txt').read_text(encoding='utf-8')
assert 'buddy_' not in cm and 'monitor_ui.c' in cm and 'lan_core.c' in cm
font=(root/'assets/fonts/monitor_font_16.c').read_text(encoding='utf-8')
assert '.line_height = 20' in font
intervals=[]
for line in font.splitlines():
    m=re.search(r'\.range_start = (\d+), \.range_length = (\d+)',line)
    if m:intervals.append(tuple(map(int,m.groups())))
for name in ['main/main.c','main/monitor/monitor_ui.c']:
    source=(root/name).read_text(encoding='utf-8')
    for cp in set(map(ord,source)):
        if cp>127:
            assert any(a<=cp<a+b for a,b in intervals),f'Uncovered UI code point U+{cp:04X} in {name}'
assert 'version: 9.5.0' in (root/'dependencies.lock').read_text()
assert (root/'tests/handheld-v1-vectors.json').is_file()
print('PASS: active startup sources, whitespace, fixed-text glyph coverage, line metrics, pinned LVGL and wire vectors')
