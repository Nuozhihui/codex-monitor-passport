import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import jsQR from '../.tools/font-converter/node_modules/jsqr/dist/jsQR.js';
const expected={
 'wifi-setup':'WIFI:T:WPA;S:Passport-ddeeff;P:a1b2c3d4e5;;',
 'wifi-page':'http://192.168.4.1/',
 'wifi-success':'http://192.168.5.26/'
};
for(const [name,payload] of Object.entries(expected)){
 const ppm=readFileSync(new URL('../build-host/'+name+'.ppm',import.meta.url));
 let offset=0;for(let n=0;n<3;++n)offset=ppm.indexOf(10,offset)+1;
 const rgba=new Uint8ClampedArray(240*320*4);
 for(let p=0;p<240*320;++p){rgba[p*4]=ppm[offset+p*3];rgba[p*4+1]=ppm[offset+p*3+1];rgba[p*4+2]=ppm[offset+p*3+2];rgba[p*4+3]=255;}
 const code=jsQR(rgba,240,320,{inversionAttempts:'dontInvert'});
 assert(code,'QR not readable in actual LVGL '+name+' framebuffer');assert.equal(code.data,payload);
}
console.log('PASS: independent decoder reads all three QR codes from actual 240×320 LVGL frames');
