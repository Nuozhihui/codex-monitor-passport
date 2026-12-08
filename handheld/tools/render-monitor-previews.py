"""Convert the actual off-screen LVGL RGB captures to PNG using only stdlib."""
from pathlib import Path
import struct
import zlib
root=Path(__file__).resolve().parent.parent/'build-host'
names=[f'page-{i}' for i in range(8)]+['pairing','settings','wifi-setup','stale','empty','wifi-page','wifi-success','waiting','failed','completed','settings-last','forget-confirm','settings-light','home-light','tasks-many','compatibility']
def png(path,w,h,rgb):
    def chunk(t,d):
        return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    rows=b''.join(b'\0'+rgb[y*w*3:(y+1)*w*3] for y in range(h))
    path.write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b''))
w=240*3
h=320*((len(names)+2)//3)
sheet=bytearray(w*h*3)
for i,n in enumerate(names):
    data=(root/(n+'.ppm')).read_bytes().split(b'\n',3)[3]
    assert len(data)==240*320*3
    png(root/(n+'.png'),240,320,data)
    for y in range(320):
        start=((i//3*320+y)*w+i%3*240)*3
        sheet[start:start+720]=data[y*720:(y+1)*720]
png(root/'preview-grid.png',w,h,sheet)
print(root/'preview-grid.png')
