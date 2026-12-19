// One photo per worker. The caller terminates the worker to reclaim the WASM heap.
// Decoder and license notices are served alongside the app. No remote conversion.
"use strict";
const base="./vendor/libheif-1.23.7/";
importScripts(base+"libheif.js");

self.onmessage=async({data:{file,pixelLimit}})=>{
 try{
  const response=await fetch(base+"libheif.wasm",{mode:"same-origin"});
  if(!response.ok)throw Error();
  const heif=libheif({wasmBinary:new Uint8Array(await response.arrayBuffer())});
  const images=new heif.HeifDecoder().decode(new Uint8Array(await file.arrayBuffer()));
  const image=images.find(item=>item.is_primary())||(images.length===1?images[0]:null);
  if(!image)throw Error();
  const width=image.get_width(),height=image.get_height();
  if(width<=0||height<=0||width*height>pixelLimit){
   self.postMessage({error:"dimensions"});
   return;
  }
  const pixels=new Uint8ClampedArray(width*height*4);
  // libheif assembles tiled photos and applies HEIF rotation and cropping.
  const result=await new Promise(resolve=>image.display({width,height,data:pixels},resolve));
  if(!result)throw Error();
  self.postMessage({width,height,pixels},[pixels.buffer]);
 }catch{self.postMessage({error:"decode"});}
};
// An asynchronous failure in the decoder must also end the pending preview.
self.onunhandledrejection=event=>{
 event.preventDefault();
 self.postMessage({error:"decode"});
};
