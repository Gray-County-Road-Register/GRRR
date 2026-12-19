import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {readGPS,readDate}=createRequire(import.meta.url)('../photo-gps.js');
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

// Reuse the GPS subdirectory and coordinate data from jpeg(). Put the new
// primary directory after those bytes so the original offsets remain valid.
function dated({little=true,stamp='2024:02:29 23:59:59',tag=0x9003,type=2,count=20,
                exif=158,gps=26,offset=176,terminator=0}={}){
 const b=new Uint8Array(12+196+2);
 b.set(new Uint8Array(jpeg(little),0,140));
 new DataView(b.buffer).setUint16(4,204);
 const v=new DataView(b.buffer,12);
 const u16=(o,x)=>v.setUint16(o,x,little),u32=(o,x)=>v.setUint32(o,x,little);
 u32(4,128);
 u16(128,2);
 u16(130,0x8769);u16(132,4);u32(134,1);u32(138,exif);
 u16(142,0x8825);u16(144,4);u32(146,1);u32(150,gps);
 u16(158,1);u16(160,tag);u16(162,type);u32(164,count);u32(168,offset);
 b.set(new TextEncoder().encode(stamp),12+176);
 b[12+195]=terminator;
 b.set([255,217],12+196);
 return b.buffer;
}
for(const little of [true,false]){
 const both=dated({little});
 assert.equal(readDate(both),'2024-02-29');
 assert.deepEqual(readGPS(both),readGPS(jpeg(little)));
 assert.equal(readDate(dated({little,stamp:'2026:12:18 00:01:27'})),'2026-12-18');
 const badGPS=dated({little,gps:0xffffffff});
 assert.equal(readGPS(badGPS),null);
 assert.equal(readDate(badGPS),'2024-02-29');
 // Offset 177 would read one byte past APP1 into the JPEG end marker.
 for(const opts of [{tag:0x0132},{tag:0x9004},{type:7},{count:19},{exif:0xffffffff},
                    {offset:177},{offset:0xffffffff},{terminator:32}]){
  const badDate=dated({little,...opts});
  assert.equal(readDate(badDate),null);
  assert.deepEqual(readGPS(badDate),readGPS(both));
 }
}
for(const stamp of ['2025:02:29 10:10:10','2024:04:31 10:10:10','2024:13:01 10:10:10',
                    '0000:01:01 00:00:00','2024:01:01 24:00:00','2024:01:01 00:60:00',
                    '2024:01:01 00:00:60','2024-01-17 08:30:00','    :  :     :  :  ']){
 assert.equal(readDate(dated({stamp})),null,stamp);
}
assert.equal(readDate(jpeg()),null);
assert.equal(readDate(new ArrayBuffer(0)),null);
const sample=dated();
for(let i=0;i<sample.byteLength-2;i++)assert.equal(readDate(sample.slice(0,i)),null);
console.log('PASS: capture day, byte order, calendar and time validation, independent GPS/date recovery, APP1 bounds');

// Metadata fixtures only. Keep a different capture day in a second Exif
// item to catch accidental use of a thumbnail or the first TIFF header.
const bytes=(...parts)=>Buffer.concat(parts.map(x=>Buffer.from(x)));
const exact=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
const big=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const small=n=>{const b=Buffer.alloc(2);b.writeUInt16BE(n);return b;};
const little32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const tiff=opts=>Buffer.from(dated(opts)).subarray(12,-2);
const box=(type,...fields)=>{const body=bytes(type,...fields);return bytes(big(body.length+4),body);};
const full=(type,version,...fields)=>box(type,[version,0,0,0],...fields);

function heif({brand='heic',version=0,offset=6,external=0,target=1,otherTarget=2,
               method=0,extraLength=0,protectedItem=0,options={},shift=0}={}){
 const wide=version===2,encode=wide?big:small;
 const ftyp=box('ftyp',brand,big(0),brand);
 const thumbnail=bytes(big(0),tiff({stamp:'2021:01:01 00:01:02'}));
 const original=bytes(big(offset),offset?'Exif\0\0':'',tiff(options));
 const storage=bytes(thumbnail,original);
 const base=method?0:ftyp.length+8;
 const info=(item,type,flag=0)=>full('infe',wide?3:2,encode(item),small(flag),type,[0]);
 const ref=(from,to)=>box('cdsc',encode(from),small(1),encode(to));
 const location=(item,start,size)=>bytes(encode(item),version?small(method):[],small(external),
  big(base),small(1),version?big(0):[],big(start),big(size));
 const meta=full('meta',0,
  full('pitm',+wide,encode(1)),
  full('iinf',+wide,encode(4),info(1,'hvc1'),info(2,'hvc1'),info(3,'Exif'),info(4,'Exif',protectedItem)),
  full('iref',+wide,ref(3,otherTarget),ref(4,target)),
  full('iloc',version,[0x44,version?0x44:0x40],encode(2),
   location(3,0,thumbnail.length),location(4,thumbnail.length+shift,original.length+extraLength)),
  method?box('idat',storage):[]);
 return exact(bytes(ftyp,method?[]:box('mdat',storage),meta));
}
function checkBoth(buffer){
 assert.deepEqual(readGPS(buffer),readGPS(sample));
 assert.equal(readDate(buffer),'2024-02-29');
}
function checkNeither(buffer){
 assert.equal(readGPS(buffer),null);
 assert.equal(readDate(buffer),null);
}
for(const options of [{},{brand:'mif1',method:1,version:1,offset:0},
                       {brand:'avif',version:2,options:{little:false}}])checkBoth(heif(options));
for(const options of [{brand:'mp42'},{external:1},{target:2},{otherTarget:1},
                      {version:1,method:2},{protectedItem:1},{offset:0xffffffff},
                      {extraLength:1},{shift:1},{shift:0xffffff00}])checkNeither(heif(options));
const shortItem=heif({extraLength:-1});
assert.equal(readDate(shortItem),null);
assert.deepEqual(readGPS(shortItem),readGPS(sample));
const heic=heif();
for(let end=0;end<heic.byteLength;end++)checkNeither(heic.slice(0,end));
for(const size of [1,4,7,0xffffffff]){
 const malformed=heic.slice(0);
 new DataView(malformed).setUint32(0,size);
 checkNeither(malformed);
}
console.log('PASS: HEIC, HEIF, AVIF primary Exif selection, iloc versions, local extents and box bounds');

const pngMagic=[137,80,78,71,13,10,26,10];
const png=(type,payload)=>exact(bytes(pngMagic,big(payload.length),type,payload,big(0)));
const riffChunk=(type,data)=>bytes(type,little32(data.length),data,Buffer.alloc(data.length%2));
function webp(type,payload){
 const body=bytes('WEBP',riffChunk('JUNK',[0]),riffChunk(type,payload));
 return exact(bytes('RIFF',little32(body.length),body));
}
checkBoth(png('eXIf',tiff()));
checkBoth(webp('EXIF',tiff()));
checkBoth(webp('EXIF',bytes('Exif\0\0',tiff({little:false}))));
checkNeither(png('IDAT',tiff()));
checkNeither(webp('VP8 ',tiff()));
checkNeither(png('eXIf',tiff()).slice(0,-1));
checkNeither(webp('EXIF',tiff()).slice(0,-1));
assert.equal(readDate(png('eXIf',tiff().subarray(0,-1))),null);
console.log('PASS: PNG and WebP metadata, padding, isolated EXIF bounds and unrelated chunks');
