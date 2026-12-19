// Browser-only normalization. Only the JPEG re-encoded from pixels can be uploaded.
export const PHOTO_LIMIT=512000;
export const PHOTO_SOURCE_LIMIT=20*1024*1024;
const pixelLimit=60000000;
const dimensionsError="Photo dimensions exceed the supported limit.";
const unsupported="Unsupported photo format. Choose HEIC, HEIF, JPEG, PNG, WebP, AVIF, GIF or BMP.";

// Android Files may supply an empty or generic MIME type. Identify the contents
// before deciding which decoder can see them. Never trust just the extension.
async function photoType(file){
 const header=new Uint8Array(await file.slice(0,264).arrayBuffer());
 const tag=(offset,length=4)=>String.fromCharCode(...header.subarray(offset,offset+length));
 if(tag(0,3)==="\xff\xd8\xff")return "image/jpeg";
 if(tag(0,8)==="\x89PNG\r\n\x1a\n")return "image/png";
 if(tag(0)==="RIFF"&&tag(8)==="WEBP")return "image/webp";
 if(["GIF87a","GIF89a"].includes(tag(0,6)))return "image/gif";
 if(tag(0,2)==="BM")return "image/bmp";
 if(tag(4)==="ftyp"){
  const size=new DataView(header.buffer).getUint32(0);
  if(size<16||size>file.size||size%4)return null;
  const brands=[tag(8)];
  for(let i=16;i+4<=Math.min(size,header.length);i+=4)brands.push(tag(i));
  if(brands.includes("avif")||brands.includes("avis"))return "image/avif";
  if(brands.some(b=>["heic","heix","hevc","hevx","mif1","msf1"].includes(b)))return "image/heic";
 }
 return null;
}

// Only fetch the local decoder when the browser cannot read a HEIC/HEIF file.
async function openHeif(file){
 const failure="Couldn’t open this HEIC or HEIF photo. Check your connection and try again, or choose a JPEG copy.";
 let worker,timer;
 try{
  worker=new Worker(new URL("./photo-heif-worker.js?v=1",import.meta.url));
  const result=await new Promise((resolve,reject)=>{
   timer=setTimeout(()=>reject(Error(failure)),30000);
   worker.onerror=worker.onmessageerror=()=>reject(Error(failure));
   worker.onmessage=({data})=>resolve(data);
   worker.postMessage({file,pixelLimit});
  });
  if(result.error==="dimensions")throw Error(dimensionsError);
  if(result.error)throw Error(failure);
  return await createImageBitmap(new ImageData(result.pixels,result.width,result.height));
 }catch(e){
  throw Error(e.message===dimensionsError?dimensionsError:failure);
 }finally{
  clearTimeout(timer);
  worker?.terminate();
 }
}

export async function compressPhoto(file){
 if(!file?.slice)throw Error(unsupported);
 if(!file.size||file.size>PHOTO_SOURCE_LIMIT)throw Error("Choose a photo up to 20 MB.");
 const type=await photoType(file);
 if(!type)throw Error(unsupported);
 let bitmap;
 try{
  const source=file.type===type?file:file.slice(0,file.size,type);
  bitmap=await createImageBitmap(source,{imageOrientation:"from-image"});
 }catch{
  if(type!=="image/heic")throw Error("Couldn’t open that photo. Try a JPEG or PNG copy.");
  bitmap=await openHeif(file);
 }
 try{
 if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>pixelLimit)throw Error(dimensionsError);
 const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");if(!ctx)throw Error("Photo conversion unavailable.");
 // Leave room for server JPEG decoding, including high-detail square photos.
 // The server independently checks the final byte count after re-encoding.
 const memoryScale=Math.sqrt(2100000/(bitmap.width*bitmap.height));
 for(const edge of [1600,1280,960,640]){
 const factor=Math.min(1,memoryScale,edge/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*factor));canvas.height=Math.max(1,Math.round(bitmap.height*factor));
 ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
 for(const quality of [.85,.72,.6]){const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));if(blob?.type==="image/jpeg"&&blob.size>0&&blob.size<=PHOTO_LIMIT)return blob;}
 }
 throw Error("Could not compress photo within 500 KiB.");
 }finally{bitmap.close();}
}

// Android Firefox treats an image MIME filter as a request for its separate
// photo picker. A generic file input lets the system offer Files / Recents.
// This is only a picker hint. compressPhoto still validates and decodes files.
export function configurePhotoPicker(input,camera=false,userAgent=globalThis.navigator?.userAgent||""){
 const files=!camera&&/Android/i.test(userAgent);
 if(files)input.removeAttribute("accept");
 // Desktop pickers may omit HEIC when the OS has no matching image codec.
 else if(!camera&&/Windows NT|X11|Macintosh/.test(userAgent)&&!/Mobile/.test(userAgent)){
  input.setAttribute("accept","image/*,.heic,.heif,.avif");
 }else input.setAttribute("accept","image/*");
 if(camera)input.setAttribute("capture","environment");
 else input.removeAttribute("capture");
 return files;
}

// Display only on this device. Never send the name as report or photo metadata.
export function photoDisplayName(file){
 return String(file?.name||"").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").trim();
}
