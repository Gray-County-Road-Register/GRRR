import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {readGPS}=createRequire(import.meta.url)('../photo-gps.js');
function jpeg(little=true,latRef='N',lonRef='W',den=1){
 const t=new ArrayBuffer(128),v=new DataView(t);
 const u16=(o,x)=>v.setUint16(o,x,little),u32=(o,x)=>v.setUint32(o,x,little);
 v.setUint16(0,little?0x4949:0x4d4d);u16(2,42);u32(4,8);u16(8,1);u16(10,0x8825);u16(12,4);u32(14,1);u32(18,26);
 u16(26,4);
 for(const [i,tag,type,count,val] of [[0,1,2,2,latRef],[1,2,5,3,80],[2,3,2,2,lonRef],[3,4,5,3,104]]){const o=28+i*12;u16(o,tag);u16(o+2,type);u32(o+4,count);if(type===2)v.setUint8(o+8,val.charCodeAt(0));else u32(o+8,val);}
 for(const [i,n] of [37,35,0,100,26,0].entries()){u32(80+i*8,n);u32(84+i*8,den);}
 const b=new Uint8Array(2+4+6+128+2);b.set([255,216,255,225,0,136,69,120,105,102,0,0]);b.set(new Uint8Array(t),12);b.set([255,217],140);return b.buffer;
}
for(const endian of [true,false]){const x=readGPS(jpeg(endian));assert(x);assert(Math.abs(x.latitude-(37+35/60))<1e-9);assert(Math.abs(x.longitude+(100+26/60))<1e-9);}
const south=readGPS(jpeg(true,'S','E'));assert(south.latitude<0&&south.longitude>0);
assert.equal(readGPS(jpeg(true,'X')),null);assert.equal(readGPS(jpeg(true,'N','W',0)),null);assert.equal(readGPS(jpeg().slice(0,30)),null);assert.equal(readGPS(new Uint8Array([1,2,3,4]).buffer),null);
console.log('PASS: little/big endian GPS, hemispheres, invalid direction, zero divisor, truncated JPEG, non-JPEG');
