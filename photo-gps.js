/* Local JPEG EXIF GPS reader. No uploads or network access. */
(function(root){
 function readGPS(buffer){
  const d=new DataView(buffer);const n=d.byteLength;
  if(n<4||d.getUint16(0)!==0xffd8)return null;
  let pos=2;
  while(pos+4<=n){
   if(d.getUint8(pos++)!==0xff)return null;
   while(pos<n&&d.getUint8(pos)===0xff)pos++;
   if(pos>=n)return null;
   const marker=d.getUint8(pos++);
   if(marker===0xda||marker===0xd9)return null;
   if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
   if(pos+2>n)return null;
   const length=d.getUint16(pos),start=pos+2,end=pos+length;
   if(length<2||end>n)return null;
   if(marker===0xe1&&end-start>=14&&d.getUint32(start)===0x45786966&&d.getUint16(start+4)===0){
    const base=start+6,limit=end-base;
    const within=(o,size)=>Number.isInteger(o)&&o>=0&&size>=0&&o<=limit-size;
    const le=d.getUint16(base)===0x4949;
    if(!le&&d.getUint16(base)!==0x4d4d)return null;
    const u16=o=>{if(!within(o,2))throw Error("EXIF bounds");return d.getUint16(base+o,le);};
    const u32=o=>{if(!within(o,4))throw Error("EXIF bounds");return d.getUint32(base+o,le);};
    const entry=(offset,tag)=>{
     const count=u16(offset);
     if(!within(offset+2,count*12))throw Error("EXIF directory");
     for(let i=0;i<count;i++){const e=offset+2+i*12;if(u16(e)===tag)return {type:u16(e+2),count:u32(e+4),value:e+8};}return null;
    };
    try{
     if(u16(2)!==42)return null;
     const ptr=entry(u32(4),0x8825);if(!ptr||ptr.type!==4||ptr.count!==1)return null;
     const gps=u32(ptr.value);
     const direction=(tag,choices)=>{const e=entry(gps,tag);if(!e||e.type!==2||e.count!==2)throw Error("GPS reference");const c=String.fromCharCode(d.getUint8(base+e.value));if(!choices.includes(c)||d.getUint8(base+e.value+1)!==0)throw Error("GPS direction");return c;};
     const angle=(tag,max)=>{const e=entry(gps,tag);if(!e||e.type!==5||e.count!==3)throw Error("GPS angle");const o=u32(e.value);const a=[0,8,16].map(k=>{const q=u32(o+k+4);if(!q)throw Error("GPS divisor");return u32(o+k)/q;});if(a[0]>max||a[1]>=60||a[2]>=60)throw Error("GPS angle");const x=a[0]+a[1]/60+a[2]/3600;if(x>max)throw Error("GPS range");return x;};
     return {latitude:angle(2,90)*(direction(1,"NS")==="S"?-1:1),longitude:angle(4,180)*(direction(3,"EW")==="W"?-1:1)};
    }catch{return null;}
   }
   pos=end;
  }
  return null;
 }
 root.GRRRPhotoGPS=Object.freeze({readGPS});
 if(typeof module!=="undefined")module.exports=root.GRRRPhotoGPS;
})(globalThis);
