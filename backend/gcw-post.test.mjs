import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {postDraft,publicObservation,publicPhoto,gcwPage} from "../gcw-post.mjs";
const id="2ba12345-aaaa-4888-aabc-123456789abc";
const record={id,segment_id:"road",published_on:"2026-12-18T12:20:00Z",observed_on:"2026-12-14",
 category:"maintenance",activity:"grading",condition:"fair",severity:"unknown",description:"Fresh cut on the shoulder.",
 has_approved_photo:true,position:"37.900001, -100.900000",review_draft:"Private description",
 flags:["private flag"],has_pending_photo:true,reason:"Private notes",version:"internal"};
const roads=new Map([["road",{name:"7 Rd",detail:"Between A Rd and B Rd · 37.900001°N, 100.900000°W"}]]);
const cfg={url:"https://fixture.invalid",publishableKey:"public",anonJwt:"anonymous",token:"private"};

test("the draft identifies the exact road observation and omits private data",()=>{
 const result=postDraft(record,roads);
 assert.equal(result.url,"https://gray-county-road-register.github.io/GRRR/?observation="+id+"#explore");
 assert.equal(gcwPage,"https://www.facebook.com/profile.php?id=61594586913880");
 assert.equal(result.text,[
  "7 Rd · Between A Rd and B Rd","Observed Dec 14, 2026 · Maintenance · grading · fair condition","",
  "Fresh cut on the shoulder.","","Community report in the Gray County Road Registry",result.url].join("\n"));
 assert.equal(result.photo,true);
 assert.equal(postDraft({...record,has_approved_photo:false},roads).photo,false);
 assert.match(postDraft(record,null).text,/^Gray County, Kansas/);
});
test("skip suspect descriptions and refuse malformed or unpublished records",()=>{
 for(const description of ["call (620) 555-1024","road@example.org","37.681111, -101.20004","https://example.invalid/","<script>"]){
  const draft=postDraft({...record,description},roads);
  assert(draft.omitted&&!draft.text.includes(description));
 }
 for(const patch of [{id:"other"},{observed_on:"2026-02-30"},{published_on:null},{category:"__proto__"}])
  assert.throws(()=>postDraft({...record,...patch},roads));
});
test("re-read only public columns for the requested ID and fail closed on missing or mismatched reports",async()=>{
 const get=async(url,opts)=>{
  const {pathname,searchParams:q}=new URL(url);
  assert.equal(pathname,"/rest/v1/grrr_published");
  assert.equal(q.get("id"),"eq."+id);
  assert.equal(q.get("select"),"id,segment_id,published_on,observed_on,category,activity,condition,severity,description,has_approved_photo");
  assert.equal(opts.cache,"no-store");assert.equal(opts.credentials,"omit");
  assert.deepEqual(opts.headers,{apikey:"public"});
  return Response.json([record]);
 };
 assert.deepEqual(await publicObservation(cfg,id,get),record);
 for(const rows of [[],[{...record,id:"wrong"}],[{...record,published_on:null}],[record,record]])
  await assert.rejects(()=>publicObservation(cfg,id,async()=>Response.json(rows)));
 await assert.rejects(()=>publicObservation(cfg,id,async()=>new Response(null,{status:403})));
 let calls=0;
 await assert.rejects(()=>publicObservation(cfg,"&select=*",async()=>{calls++;}));
 assert.equal(calls,0);
});
test("only a current public JPEG can be offered for download",async()=>{
 const photo=await publicPhoto(cfg,id,async(url,opts)=>{
  assert.equal(url,cfg.url+"/functions/v1/grrr-photos");
  assert.equal(opts.headers.Authorization,"Bearer anonymous");
  assert.equal(opts.cache,"no-store");assert.equal(opts.credentials,"omit");
  assert.deepEqual(JSON.parse(opts.body),{action:"public",submission_id:id});
  return new Response(new Blob(["fixture"],{type:"image/jpeg"}));
 });
 assert.equal(photo.type,"image/jpeg");
 for(const [size,type] of [[0,"image/jpeg"],[512001,"image/jpeg"],[20,"text/html"]]){
  await assert.rejects(()=>publicPhoto(cfg,id,async()=>new Response(new Blob([new Uint8Array(size)],{type}))));
 }
});
test("Facebook handoff is only offered from Published and does not use a Facebook API or embedded SDK",()=>{
 const source=readFileSync("moderator.js","utf8"),ui=readFileSync("gcw-post.mjs","utf8");
 assert.match(source,/if\(r\.status==="published"\)\{\s*const post=button\("Facebook post"/);
 assert.match(source,/tab==="published"&&card.isConnected\)facebook.open/);
 assert.match(source,/function clearPhotos\(\)\{\s*facebook.reset\(\)/);
 assert(!/graph\.facebook|connect\.facebook|\.innerHTML|localStorage|sessionStorage|window\.open/.test(ui));
 assert.match(ui,/navigator\.clipboard\.writeText\(value\)/);
 assert.match(ui,/link\("Open GCW",gcwPage\)/);
});
