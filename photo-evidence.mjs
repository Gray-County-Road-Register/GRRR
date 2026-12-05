// Browser-only normalization; canvas JPEG encoding discards original EXIF metadata.
export const PHOTO_LIMIT=512000;
export async function compressPhoto(file){
 if(!file||!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size<1||file.size>20*1024*1024)throw Error("Choose a JPEG, PNG or WebP photo under 20 MB.");
 const bitmap=await createImageBitmap(file,{imageOrientation:"from-image"});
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
