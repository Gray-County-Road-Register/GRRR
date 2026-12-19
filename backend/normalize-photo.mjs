// Both authenticated edits and public submissions must upload only pixels
// re-encoded on the server, even if the browser already stripped metadata.
const limit=512000;

// Average each 2×2 region in RGBA space. Repeat the last row/column at odd
// edges so one-pixel dimensions and details at the border are preserved.
function halfSize({width,height,data}){
 const w=Math.ceil(width/2),h=Math.ceil(height/2);
 const pixels=new Uint8Array(w*h*4);
 for(let y=0;y<h;y++){
  const row=y*2*width,next=Math.min(y*2+1,height-1)*width;
  for(let x=0;x<w;x++){
   const left=x*2,right=Math.min(left+1,width-1);
   const a=(row+left)*4,b=(row+right)*4,c=(next+left)*4,d=(next+right)*4;
   const dest=(y*w+x)*4;
   for(let k=0;k<3;k++)pixels[dest+k]=(data[a+k]+data[b+k]+data[c+k]+data[d+k]+2)>>2;
   pixels[dest+3]=255;
  }
 }
 return {width:w,height:h,data:pixels};
}

export function normalizePhoto(jpeg,photo){
 if(typeof photo!=="string"||!photo.length||photo.length>Math.ceil(limit/3)*4||
    photo.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(photo))throw Error("invalid");
 const bytes=Uint8Array.from(atob(photo),c=>c.charCodeAt(0));
 if(bytes.length<4||bytes.length>limit||bytes[0]!==255||bytes[1]!==216||
    bytes.at(-2)!==255||bytes.at(-1)!==217)throw Error("invalid");
 const {width,height,data}=jpeg.decode(bytes,{
  useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:4,maxMemoryUsageInMB:48
 });
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
    width*height>4000000||data.length!==width*height*4)throw Error("invalid");
 // Preserve the existing quality and digest when possible. Browser JPEGs
 // can grow during encoding. Reduce pixels locally before any reservation.
 let image={width,height,data};
 for(let attempt=0;attempt<3;attempt++){
  const clean=jpeg.encode(image,75).data;
  if(!clean.length)throw Error("invalid");
  if(clean.length<=limit)return new Uint8Array(clean);
  if(attempt===2||(image.width===1&&image.height===1))break;
  image=halfSize(image);
 }
 return null;
}
