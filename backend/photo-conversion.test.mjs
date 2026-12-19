import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {compressPhoto,PHOTO_SOURCE_LIMIT,configurePhotoPicker} from "../photo-evidence.mjs";

// Synthetic FFmpeg testsrc2 color bars. One 320×192 HEVC frame with HEIF irot=1.
const bytes=readFileSync("backend/fixtures/rotation.heic");
const workerCode=readFileSync("photo-heif-worker.js","utf8");
function decode(file,pixelLimit=60000000){
 return new Promise((resolve,reject)=>{
  const self={postMessage:resolve};
  // Exercise the shipped decoder offline without depending on OS image codecs.
  const context={
   self,Uint8Array,Uint8ClampedArray,setTimeout,clearTimeout,
   location:{href:"https://example.invalid/photo-heif-worker.js"},
   importScripts(path){
    assert.match(path,/^\.\/vendor\/libheif-[\d.]+\/libheif\.js$/);
    runInNewContext(readFileSync(path,"utf8"),context);
   },
   async fetch(path,options){
    assert.equal(options.mode,"same-origin");
    assert.match(path,/^\.\/vendor\/libheif-[\d.]+\/libheif\.wasm$/);
    return new Response(readFileSync(path));
   }
  };
  self.location=context.location;
  runInNewContext(workerCode,context);
  self.onmessage({data:{file,pixelLimit}}).catch(reject);
 });
}
test("offline HEIF worker applies rotation, checks size before display and rejects broken HEIF",async()=>{
 const photo=new File([bytes],"phone.heic");
 const {width,height,pixels}=await decode(photo);
 assert.equal(width,192);
 assert.equal(height,320);
 assert.equal(pixels.byteLength,width*height*4);
 assert.ok(pixels[0]<20&&pixels[1]>230&&pixels[2]>230&&pixels[3]===255);
 assert.equal((await decode(photo,500)).error,"dimensions");
 assert.equal((await decode(photo.slice(0,33))).error,"decode");
});

test("use actual bytes for Files selections and avoid worker downloads on native success",async t=>{
 const expected=new Blob(["normalized"],{type:"image/jpeg"});
 const seen=[];
 globalThis.createImageBitmap=async source=>{
  seen.push(source.type);
  return {width:20,height:20,close(){}};
 };
 globalThis.document={createElement:()=>({
  getContext:()=>({fillRect(){},drawImage(){}}),
  toBlob(callback,type){assert.equal(type,"image/jpeg");callback(expected);}
 })};
 t.after(()=>{delete globalThis.document;delete globalThis.createImageBitmap;});
 for(const [header,type] of [
  [bytes,"image/heic"],["\xff\xd8\xff\xe1","image/jpeg"],
  ["\x89PNG\r\n\x1a\n","image/png"],["RIFF1234WEBP","image/webp"],
  ["GIF89a","image/gif"],["BM","image/bmp"],
  ["\0\0\0\x14ftypmif1\0\0\0\0avif","image/avif"]
 ]){
  const selection=new File([Buffer.from(header,"latin1")],"IMG.HEIC",{type:"application/octet-stream"});
  assert.equal(await compressPhoto(selection),expected);
  assert.equal(seen.at(-1),type);
 }
 for(const header of ["<svg/>","%PDF","\0\0\0\x10ftypmp42\0\0\0\0","\0\0\0\x1cftypheic"]){
  await assert.rejects(compressPhoto(new File([header],"IMG.HEIC",{type:"image/heic"})),/Unsupported photo/);
 }
 await assert.rejects(compressPhoto({size:PHOTO_SOURCE_LIMIT+1,slice(){assert.fail();}}),/20 MB/);
 assert.equal(seen.length,7);
});

test("the desktop picker includes HEIC even without a system codec",()=>{
 const input={setAttribute(key,value){this[key]=value;},removeAttribute(key){delete this[key];}};
 configurePhotoPicker(input,false,"Mozilla/5.0 (Windows NT 10.0) Firefox");
 assert.equal(input.accept,"image/*,.heic,.heif,.avif");
});

test("a Files selection with no MIME type reaches the local fallback and releases its worker",async t=>{
 let terminated=0,drawn=false;
 globalThis.Worker=class{
  constructor(url){assert.match(url.pathname,/\/photo-heif-worker\.js$/);}
  async postMessage({file,pixelLimit}){
   assert.equal(pixelLimit,60000000);
   this.onmessage({data:await decode(file,pixelLimit)});
  }
  terminate(){terminated++;}
 };
 globalThis.ImageData=class{
  constructor(pixels,width,height){Object.assign(this,{pixels,width,height});}
 };
 globalThis.createImageBitmap=async source=>{
  if(source instanceof Blob)throw Error("Native HEIC unavailable");
  assert.equal(source.width,192);
  assert.equal(source.height,320);
  return {...source,close(){}};
 };
 globalThis.document={createElement:()=>({
  getContext:()=>({fillRect(){},drawImage(){drawn=true;}}),
  toBlob(callback,type){callback(new Blob(["canvas"],{type}));}
 })};
 t.after(()=>{
  for(const key of ["Worker","ImageData","createImageBitmap","document"])delete globalThis[key];
 });
 const output=await compressPhoto(new File([bytes],"from-files.HEIC"));
 assert.equal(drawn,true);
 assert.equal(output.type,"image/jpeg");
 assert.equal(terminated,1);
 await assert.rejects(compressPhoto(new File([bytes.subarray(0,40)],"bad.HEIC")),/Couldn’t open/);
 assert.equal(terminated,2);
});

test("large and square photos fit the server decoder's pixel budget",async t=>{
 let source;
 const outputs=[];
 globalThis.createImageBitmap=async()=>({...source,close(){}});
 globalThis.document={createElement:()=>({
  getContext:()=>({fillRect(){},drawImage(_,x,y,w,h){outputs.push([w,h]);}}),
  toBlob(callback,type){callback(new Blob(["jpeg"],{type}));}
 })};
 t.after(()=>{delete globalThis.document;delete globalThis.createImageBitmap;});
 for(const [width,height] of [[3024,4032],[2000,2000],[320,192]]){
  source={width,height};
  await compressPhoto(new File([bytes],"photo.heic"));
 }
 assert.deepEqual(outputs,[[1200,1600],[1449,1449],[320,192]]);
});
