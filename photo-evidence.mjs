// Browser-only normalization; canvas JPEG encoding discards original EXIF metadata.
export const PHOTO_LIMIT=512000;
// The gallery can offer high-efficiency phone photos. Only accept still
// raster formats the local decoder can open. Never upload the source file.
const formats=new Set(["image/jpeg","image/png","image/webp","image/heic","image/heif","image/avif"]);
export async function compressPhoto(file){
 if(!file||!formats.has(file.type))throw Error("Unsupported photo format. Choose a JPEG, PNG or WebP copy.");
 if(!file.size||file.size>20*1024*1024)throw Error("Choose a photo up to 20 MB.");
 let bitmap;
 try{bitmap=await createImageBitmap(file,{imageOrientation:"from-image"});}
 catch{throw Error("This browser can’t open that photo. Save a JPEG copy and choose it again.");}
 try{
 if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>60000000)throw Error("Photo dimensions exceed the supported limit.");
 const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");if(!ctx)throw Error("Photo conversion unavailable.");
 for(const edge of [2000,1600,1280,960,640]){
 const factor=Math.min(1,edge/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*factor));canvas.height=Math.max(1,Math.round(bitmap.height*factor));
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
 else input.setAttribute("accept","image/*");
 if(camera)input.setAttribute("capture","environment");
 else input.removeAttribute("capture");
 return files;
}

// Display only on this device. Never send the name as report or photo metadata.
export function photoDisplayName(file){
 return String(file?.name||"").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").trim();
}
