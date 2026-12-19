/* Local photo EXIF readers. No uploads or network access. */
(function(root){
 // Restrict every offset to the containing segment, box, or chunk. A DataView
 // constructed directly from the underlying buffer would lose that boundary.
 function view(d,start,size=d.byteLength-start){
  if(start<0||size<0||start>d.byteLength-size)throw Error("Photo bounds");
  return new DataView(d.buffer,d.byteOffset+start,size);
 }
 function code(d,pos){
  return String.fromCharCode(d.getUint8(pos),d.getUint8(pos+1),d.getUint8(pos+2),d.getUint8(pos+3));
 }
 function jpegExif(d){
  const n=d.byteLength;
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
    return view(d,start+6,end-start-6);
   }
   pos=end;
  }
  return null;
 }

 // PNG eXIf holds raw TIFF. WebP EXIF may include the JPEG Exif prefix.
 function chunkExif(d,webp){
  const end=webp?8+d.getUint32(4,true):d.byteLength;
  if(end>d.byteLength)return null;
  let pos=webp?12:8;
  for(let i=0;i<4096&&pos+8<=end;i++){
   const type=code(d,pos+(webp?0:4));
   const length=d.getUint32(pos+(webp?4:0),webp);
   const next=pos+8+length+(webp?length%2:4);
   if(next>end||(!webp&&type==="IEND"))return null;
   if(type===(webp?"EXIF":"eXIf")){
    const data=view(d,pos+8,length);
    return webp&&code(data,0)==="Exif"&&data.getUint16(4)===0?view(data,6):data;
   }
   pos=next;
  }
  return null;
 }

 // HEIF / AVIF use ISO BMFF boxes. Read only the top-level metadata and
 // its item tables, never look for a TIFF signature in compressed pixels.
 function boxes(d,pos=0){
  const list=[];
  while(pos<d.byteLength){
   if(list.length>=4096)throw Error("Too many boxes");
   let size=d.getUint32(pos),header=8;
   if(size===1){size=Number(d.getBigUint64(pos+8));header=16;}
   else if(size===0)size=d.byteLength-pos;
   list.push({type:code(d,pos+4),data:view(d,pos+header,size-header)});
   pos+=size;
  }
  return list;
 }
 function one(list,type){
  const matches=list.filter(box=>box.type===type);
  if(matches.length!==1)throw Error("Missing or ambiguous box");
  return matches[0].data;
 }
 function id(d,pos,wide){
  return wide?d.getUint32(pos):d.getUint16(pos);
 }
 function primaryExif(meta){
  const pitm=one(meta,"pitm"),info=one(meta,"iinf"),refs=one(meta,"iref");
  if(pitm.getUint8(0)>1||info.getUint8(0)>1||refs.getUint8(0)>1)return null;
  const primary=id(pitm,4,pitm.getUint8(0));
  const entries=boxes(info,info.getUint8(0)?8:6);
  if(!primary||entries.length!==id(info,4,info.getUint8(0)))return null;
  const exif=new Set();
  for(const {type,data} of entries){
   if(type!=="infe")continue;
   const version=data.getUint8(0);
   if(version!==2&&version!==3)continue;
   const end=version===3?8:6;
   if(data.getUint16(end)===0&&code(data,end+2)==="Exif")exif.add(id(data,4,version===3));
  }
  // A cdsc reference runs from metadata to the image it describes. Ignore
  // other photos, thumbnails, and ambiguous descriptions in a collection.
  const wide=refs.getUint8(0),width=wide?4:2;
  let selected=null;
  for(const {type,data} of boxes(refs,4)){
   if(type!=="cdsc")continue;
   const item=id(data,0,wide),count=data.getUint16(width);
   if(!item||item===primary||!exif.has(item))continue;
   if(count>4096||data.byteLength!==width+2+count*width)return null;
   for(let i=0;i<count;i++){
    if(id(data,width+2+i*width,wide)!==primary)continue;
    if(selected!==null&&selected!==item)return null;
    selected=item;
   }
  }
  return selected;
 }
 function heifExif(d){
  const top=boxes(d),ftyp=one(top,"ftyp");
  const brands=["heic","heix","hevc","hevx","mif1","msf1","avif","avis"];
  let known=false;
  for(let i=0;i+4<=ftyp.byteLength&&i<256;i+=4){
   if(i!==4&&brands.includes(code(ftyp,i)))known=true;
  }
  if(!known)return null;
  const meta=boxes(one(top,"meta"),4),item=primaryExif(meta);
  if(!item)return null;

  const loc=one(meta,"iloc"),version=loc.getUint8(0);
  if(version>2)return null;
  const offsetSize=loc.getUint8(4)>>4,lengthSize=loc.getUint8(4)&15;
  const baseSize=loc.getUint8(5)>>4,indexSize=version?loc.getUint8(5)&15:0;
  const idSize=version===2?4:2;
  let pos=6;
  function take(size){
   if(!size)return 0;
   if(size!==2&&size!==4&&size!==8)throw Error("Invalid item field size");
   const n=size===8?Number(loc.getBigUint64(pos)):id(loc,pos,size===4);
   pos+=size;
   if(!Number.isSafeInteger(n))throw Error("Invalid item offset");
   return n;
  }
  const count=take(idSize);
  if(count>4096)return null;
  let payload=null;
  for(let i=0;i<count;i++){
   const current=take(idSize),method=version?take(2):0,external=take(2);
   const base=take(baseSize),extents=take(2);
   if(current!==item){
    pos+=extents*(indexSize+offsetSize+lengthSize);
    if(pos>loc.byteLength)return null;
    continue;
   }
   // Only support local, contiguous metadata. Never follow external files.
   if(payload||external||method>1||extents!==1)return null;
   take(indexSize);
   const start=base+take(offsetSize),length=take(lengthSize);
   if(length<12||length>1024*1024)return null;
   if(method===1)payload=view(one(meta,"idat"),start,length);
   else{
    if(!top.some(({type,data})=>type==="mdat"&&start>=data.byteOffset&&
       start+length<=data.byteOffset+data.byteLength))return null;
    payload=view(d,start,length);
   }
  }
  // The first four bytes give the TIFF offset relative to their end.
  return payload&&view(payload,4+payload.getUint32(0));
 }
 function exif(d){
  if(d.getUint16(0)===0xffd8)return jpegExif(d);
  if(d.getUint32(0)===0x89504e47&&d.getUint32(4)===0x0d0a1a0a)return chunkExif(d,false);
  if(code(d,0)==="RIFF"&&code(d,8)==="WEBP")return chunkExif(d,true);
  if(code(d,4)==="ftyp")return heifExif(d);
  return null;
 }

 function readDirectory(buffer,pointerTag,read){
  try{
   const d=exif(new DataView(buffer));
   if(!d)return null;
   const within=(o,size)=>o>=0&&size>=0&&o<=d.byteLength-size;
   const le=d.getUint16(0)===0x4949;
   if(!le&&d.getUint16(0)!==0x4d4d)return null;
   const u16=o=>d.getUint16(o,le),u32=o=>d.getUint32(o,le);
   const entry=(offset,tag)=>{
    if(offset<8)throw Error("Invalid EXIF offset");
    const count=u16(offset);
    if(!within(offset+2,count*12))throw Error("EXIF directory");
    for(let i=0;i<count;i++){const e=offset+2+i*12;if(u16(e)===tag)return {type:u16(e+2),count:u32(e+4),value:e+8};}return null;
   };
   if(u16(2)!==42)return null;
   const ptr=entry(u32(4),pointerTag);
   if(!ptr||ptr.type!==4||ptr.count!==1)return null;
   const directory=u32(ptr.value);
   return read({field:tag=>entry(directory,tag),u32,within,d});
  }catch{return null;}
 }
 function readGPS(buffer){
  return readDirectory(buffer,0x8825,({field,u32,d})=>{
   const direction=(tag,choices)=>{
    const e=field(tag);
    if(!e||e.type!==2||e.count!==2)throw Error("GPS reference");
    const c=String.fromCharCode(d.getUint8(e.value));
    if(!choices.includes(c)||d.getUint8(e.value+1)!==0)throw Error("GPS direction");
    return c;
   };
   const angle=(tag,max)=>{
    const e=field(tag);
    if(!e||e.type!==5||e.count!==3)throw Error("GPS angle");
    const o=u32(e.value);
    const a=[0,8,16].map(k=>{
     const q=u32(o+k+4);
     if(!q)throw Error("GPS divisor");
     return u32(o+k)/q;
    });
    if(a[0]>max||a[1]>=60||a[2]>=60)throw Error("GPS angle");
    const x=a[0]+a[1]/60+a[2]/3600;
    if(x>max)throw Error("GPS range");
    return x;
   };
   return {latitude:angle(2,90)*(direction(1,"NS")==="S"?-1:1),longitude:angle(4,180)*(direction(3,"EW")==="W"?-1:1)};
  });
 }
 function readDate(buffer){
  // Preserve the camera's calendar day, including for photos near midnight.
  // Only DateTimeOriginal records capture. File and editing dates can differ.
  return readDirectory(buffer,0x8769,({field,u32,within,d})=>{
   const e=field(0x9003);
   if(!e||e.type!==2||e.count!==20)return null;
   const offset=u32(e.value);
   if(offset<8||!within(offset,20))return null;
   const stamp=String.fromCharCode(...new Uint8Array(d.buffer,d.byteOffset+offset,20));
   const parts=/^(\d{4}):(\d{2}):(\d{2}) (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\x00$/.exec(stamp);
   if(!parts||parts[1]==="0000")return null;
   const day=parts.slice(1).join("-");
   const test=new Date(day+"T00:00:00Z");
   return Number.isFinite(test.getTime())&&test.toISOString().slice(0,10)===day?day:null;
  });
 }
 root.GRRRPhotoGPS=Object.freeze({readGPS,readDate});
 if(typeof module!=="undefined")module.exports=root.GRRRPhotoGPS;
})(globalThis);
