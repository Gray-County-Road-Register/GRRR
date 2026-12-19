import {normalizePhoto} from "./normalize-photo.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {createRequire, stripTypeScriptTypes} from "node:module";
import {test} from "node:test";
import {validate} from "./validation.mjs";

// Exercise the actual handler with an isolated Deno shim. There is no network
// access or live moderator account in these tests.
const source=readFileSync(new URL("./moderator.ts",import.meta.url),"utf8");
const start=new Function("Deno","fetch","jpeg","validate","normalizePhoto",stripTypeScriptTypes(
 source.replace('import jpeg from "npm:jpeg-js@0.4.4";',"")
       .replace('import {normalizePhoto} from "./normalize-photo.mjs";',"")
       .replace('import {validate} from "./validation.mjs";',"")
));
const actor="12345678-1234-4321-8abc-123456789001";
const id="12345678-1234-4321-8abc-123456789002";
const version="12345678-1234-4321-8abc-123456789003";
const next="12345678-1234-4321-8abc-123456789004";
const photoId="12345678-1234-4321-8abc-123456789005";
const objectKey=photoId+"/compressed.jpg";
const fields={segment_id:"ng911:1",observed_on:"2022-06-16",category:"surface",activity:"potholes",
 condition:"poor",severity:"moderate",position:"East of 15 Rd",description:"Potholes in both lanes."};
const publish={action:"save",mode:"publish",id,version,status:"pending",fields,reviewed:true,reason:""};
const correct={...publish,mode:"correct",status:"published",reason:"Fixed road section."};
const attach={action:"attach",id,version,status:"published",photo:Buffer.from([255,216,255,217]).toString("base64")};
const origin="https://gray-county-road-register.github.io";

function fixture(overrides={}){
 let handle;
 const calls=[],uploads=[],decodes=[],encodes=[];
 const env={SUPABASE_URL:"https://test.invalid",SUPABASE_SERVICE_ROLE_KEY:"fixture"};
 const rpcResults={
  grrr_edit_list:{records:[{id,version}],next},
  grrr_edit_check:{status:"ok"},
  grrr_edit_save:{status:"published"},
  grrr_edit_reserve:{status:"reserved",photo_id:photoId,object_key:objectKey},
  grrr_edit_finish:{status:"pending_review",version:next},
  grrr_moderator_queue:[{id}],
  grrr_moderator_decide:"rejected",
  ...overrides.rpc,
 };
 const fetch=async(url,options)=>{
  const path=new URL(url).pathname;
  if(path==="/auth/v1/user"){
   assert.equal(options.headers.Authorization,"Bearer session");
   return Response.json({id:actor},{status:overrides.auth||200});
  }
  if(path.startsWith("/rest/v1/rpc/")){
   const name=path.split("/").at(-1);
   calls.push({name,args:JSON.parse(options.body)});
   const result=rpcResults[name];
   if(result instanceof Error)throw result;
   return Response.json(result);
  }
  uploads.push({path,options});
  if(overrides.storage instanceof Error)throw overrides.storage;
  return Response.json({},{status:overrides.storage||200});
 };
 const codec=overrides.codec||{
  decode(bytes,options){
   decodes.push(options);
   return {width:2,height:2,data:new Uint8Array(16),exifBuffer:"private",comments:["private"],...overrides.decoded};
  },
  encode(image){
   encodes.push(image);
   return {data:overrides.encoded||new Uint8Array([255,216,12,255,217])};
  },
 };
 start({serve:handler=>{handle=handler;},env:{get:k=>env[k]}},fetch,codec,validate,normalizePhoto);
 const send=async(body,headers={})=>{
  const response=await handle(new Request("https://test.invalid/functions/v1/grrr-moderator",{
   method:"POST",headers:{Origin:origin,Authorization:"Bearer session","Content-Type":"application/json",...headers},
   body:JSON.stringify(body)
  }));
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  return {code:response.status,data:await response.json()};
 };
 return {calls,uploads,decodes,encodes,send};
}

test("requires the correct origin, authenticated actor, and moderator access",async()=>{
 const f=fixture();
 assert.equal((await f.send(publish,{Origin:"https://example.invalid"})).code,403);
 assert.equal((await f.send(publish,{Authorization:""})).code,401);
 assert.equal((await f.send(publish,{"Content-Type":"text/plain"})).code,415);
 assert.equal((await fixture({auth:401}).send(publish)).code,401);
 assert.equal((await f.send({...publish,p_actor:actor})).code,400);
 assert.equal((await f.send({...publish,reason:"x".repeat(8200)})).code,400);
 assert.deepEqual(f.calls,[]);
 for(const action of ["list","save"]){
  const denied=fixture({rpc:{["grrr_edit_"+action]:{error:"forbidden"}}});
  const request=action==="list"?{action:"records",status:"pending"}:correct;
  assert.equal((await denied.send(request)).code,403);
 }
});

test("alert lookup authorizes the signed-in moderator and reads just one full ID",async()=>{
 const query={action:"review_item",id};
 const record={id,version,status:"pending",has_pending_photo:true};
 const photo={id:photoId,submission_id:id,parent_status:"pending",kind:"compressed"};
 const item={record,photo};
 const forItem=data=>fixture({rpc:{grrr_review_item:data}});
 const f=forItem({...item,extra:"private"});
 assert.deepEqual(await f.send(query),{code:200,data:item});
 assert.deepEqual(f.calls,[{name:"grrr_review_item",args:{p_actor:actor,p_id:id}}]);
 assert.equal((await fixture({auth:401}).send(query)).code,401);
 assert.equal((await forItem({error:"forbidden"}).send(query)).code,403);
 for(const bad of [{id:id.slice(0,8)},{id:id+"?next=publish"},{reviewed:true},{p_actor:next},{photo_id:photoId}]){
  assert.equal((await f.send({...query,...bad})).code,400);
 }
 assert.equal(f.calls.length,1);
 const closed={record:null,photo:null};
 assert.deepEqual(await forItem(closed).send(query),{code:200,data:closed});
 for(const bad of [{record:{...record,id:next},photo},{record:null,photo},{record:{...record,status:"rejected"},photo:null},
  ...[{submission_id:next},{parent_status:"published"},{kind:"original"}].map(change=>({record,photo:{...photo,...change}}))]){
  assert.equal((await forItem(bad).send(query)).code,503);
 }
});

test("published pagination and legacy queue/decision flows",async()=>{
 const f=fixture();
 const request={action:"records",status:"published",before:id};
 assert.deepEqual(await f.send(request),{code:200,data:{records:[{id,version}],next}});
 assert.deepEqual(f.calls[0].args,{p_actor:actor,p_status:"published",p_before:id});
 assert.equal((await f.send({...request,before:"invalid"})).code,400);
 assert.equal((await f.send({...request,status:"rejected"})).code,400);
 assert.deepEqual((await f.send({action:"queue"})).data,{records:[{id}]});
 assert.deepEqual((await f.send({action:"decide",decision:"rejected",id,reason:"Duplicate"})).data,{status:"rejected"});
 assert.equal(f.calls.length,3);
});

test("saves drafts, publishes, corrects, or rejects against the exact displayed version",async()=>{
 const reject={...publish,fields:undefined,mode:"reject",reviewed:false,reason:"Duplicate"};
 for(const [body,status] of [[publish,"published"],[correct,"published"],[{...publish,mode:"draft",reviewed:false},"pending"],[reject,"rejected"]]){
  const f=fixture({rpc:{grrr_edit_save:{status,private:"not returned"}}});
  assert.deepEqual(await f.send(body),{code:200,data:{status}});
  const {name,args}=f.calls[0];
  assert.equal(name,"grrr_edit_save");
  assert.equal(args.p_actor,actor);
  assert.equal(args.p_version,version);
  assert.equal(args.p_reviewed,body.reviewed);
  assert.equal(args.p_mode,body.mode);
  assert.deepEqual(args.p_fields,body.fields??null);
  assert.ok(args.p_reason);
 }
 const stale=fixture({rpc:{grrr_edit_save:{error:"stale"}}});
 assert.deepEqual(await stale.send(correct),{code:409,data:{error:"stale"}});
});

test("rejects malformed corrections and attempts to alter protected attributes",async()=>{
 const f=fixture();
 for(const edit of [{reviewed:false},{reviewed:"true"},{reason:" "},{mode:"draft"},{mode:"reject"},
  {version:null},{status:"pending"},{reason:"x".repeat(301)},{fields:[]},{fields:{...fields,source:"official"}},
  {fields:{...fields,update_for:next,update_kind:"update"}},{update_for:next,update_kind:"duplicate"},
  {fields:{...fields,category:"traffic"}},{fields:{...fields,position:""}},{fields:{...fields,observed_on:"2098-01-01"}}]){
  assert.equal((await f.send({...correct,...edit})).code,400);
 }
 assert.equal((await f.send({...publish,reviewed:false})).code,400);
 assert.equal((await f.send({...publish,mode:"reject",fields:undefined})).code,400);
 assert.deepEqual(f.calls,[]);
});

test("a merge requires distinct observations, both revisions, an explicit review and a reason",async()=>{
 const targetId="12345678-1234-4321-8abc-123456789006";
 const merge={...publish,mode:"merge",target_id:targetId,target_version:next,reason:"  Same location and date.  "};
 const f=fixture({rpc:{grrr_edit_merge:{status:"merged",internal:"not returned"}}});
 for(const patch of [
  {target_id:undefined},{target_version:undefined},{target_id:id.toUpperCase()},
  {target_version:"invalid"},{reviewed:false},{reason:" "},{mode:"publish"},{mode:"draft"},
  {status:"published"},{fields:undefined},{fields:{...fields,moderator_id:actor}}
 ])assert.equal((await f.send({...merge,...patch})).code,400);
 assert.deepEqual(f.calls,[]);
 assert.deepEqual(await f.send(merge),{code:200,data:{status:"merged"}});
 assert.deepEqual(f.calls,[{name:"grrr_edit_merge",args:{
  p_actor:actor,p_id:id,p_version:version,p_target_id:targetId,p_target_version:next,
  p_reason:merge.reason.trim(),p_reviewed:true,p_fields:fields
 }}]);
 for(const error of ["busy","stale"]){
  const conflict=fixture({rpc:{grrr_edit_merge:{error}}});
  assert.deepEqual(await conflict.send(merge),{code:409,data:{error}});
  assert.equal(conflict.calls.length,1);
 }
});

test("checks authorization and revision before touching JPEG bytes",async()=>{
 for(const [error,code] of [["stale",409],["busy",409],["forbidden",403],["invalid",400],["photo_upload_closed",503],["capacity",429],["unknown",503]]){
  const f=fixture({rpc:{grrr_edit_check:{error}}});
  assert.equal((await f.send(attach)).code,code);
  assert.deepEqual(f.decodes,[]);
  assert.deepEqual(f.uploads,[]);
  assert.equal(f.calls.length,1);
 }
});

test("enforces photo size, pixel, MIME and path constraints",async()=>{
 for(const [options,body] of [
  [{},{...attach,photo:"not a JPEG"}],
  [{},{...attach,photo:btoa("PNG bytes")}],
  [{},{...attach,photo:"x".repeat(720000)}],
  [{},{...attach,object_key:objectKey}],
  [{decoded:{width:2001,height:2000}},attach],
  [{encoded:new Uint8Array(512001)},attach],
 ]){
  const f=fixture(options);
  assert.equal((await f.send(body)).code,400);
  assert.equal(f.uploads.length,0);
  assert.ok(f.calls.every(call=>call.name==="grrr_edit_check"));
 }
 const f=fixture({rpc:{grrr_edit_reserve:{status:"reserved",photo_id:photoId,object_key:id+"/compressed.jpg"}}});
 assert.equal((await f.send(attach)).code,503);
 assert.equal(f.uploads.length,0);
});

test("uploads only re-encoded pixels to a new private key and queues separate review",async()=>{
 const f=fixture();
 assert.deepEqual(await f.send(attach),{code:200,data:{status:"pending_review",version:next}});
 assert.deepEqual(Object.keys(f.encodes[0]).sort(),["data","height","width"]);
 assert.equal(f.decodes[0].maxResolutionInMP,4);
 assert.equal(f.decodes[0].maxMemoryUsageInMB,48);
 const {path,options}=f.uploads[0];
 assert.equal(path,"/storage/v1/object/grrr-evidence/"+objectKey);
 assert.equal(options.method,"POST");
 assert.equal(options.headers["x-upsert"],"false");
 assert.equal(options.headers["Content-Type"],"image/jpeg");
 assert.deepEqual(f.calls.map(c=>c.name),["grrr_edit_check","grrr_edit_reserve","grrr_edit_finish"]);
 assert.equal(f.calls[1].args.p_sha,createHash("sha256").update(options.body).digest("hex"));
 assert.equal(f.calls[1].args.p_bytes,options.body.byteLength);
 assert.deepEqual(f.calls[2].args,{p_actor:actor,p_id:id,p_version:version,p_status:"published",p_photo:photoId,p_uploaded:true});
});

test("cancels failed storage, never retries or cancels a possibly committed finish",async()=>{
 for(const storage of [409,new Error("connection lost")]){
  const f=fixture({storage,rpc:{grrr_edit_finish:{status:"cancelled"}}});
  assert.equal((await f.send(attach)).code,503);
  assert.equal(f.calls.at(-1).args.p_uploaded,false);
  assert.equal(f.uploads.length,1);
 }
 for(const [result,code] of [[new Error("lost receipt"),503],[{error:"stale"},409],[{error:"forbidden"},403]]){
  const f=fixture({rpc:{grrr_edit_finish:result}});
  assert.equal((await f.send(attach)).code,code);
  assert.deepEqual(f.calls.filter(c=>c.name==="grrr_edit_finish").map(c=>c.args.p_uploaded),[true]);
 }
});

// If a local copy is present, also verify the pinned production JPEG codec.
// Normal CI stays dependency-free.
const require=createRequire(import.meta.url);
let codec;
try{if(require("jpeg-js/package.json").version==="0.4.4")codec=require("jpeg-js");}catch{}
test("jpeg-js strips EXIF and comments from the replacement",{skip:!codec},async()=>{
 const bytes=codec.encode({width:2,height:2,data:new Uint8Array(16).fill(128),exifBuffer:Buffer.from("Exif\0\0secret"),comments:["private details"]},75).data;
 assert.ok(bytes.includes("secret")&&bytes.includes("private details"));
 const f=fixture({codec});
 assert.equal((await f.send({...attach,photo:bytes.toString("base64")})).code,200);
 const uploaded=Buffer.from(f.uploads[0].options.body);
 assert.ok(!uploaded.includes("secret")&&!uploaded.includes("private details"));
 assert.equal(codec.decode(uploaded).width,2);
});

test("only the moderator's explicit preview action can approve the exact published attachment",async()=>{
 const photo={...attach,approve_now:true};
 const r={status:"approved",version:next,has_pending_photo:true};
 const f=fixture({rpc:{grrr_edit_approve_upload:{...r,object_key:objectKey}}});
 for(const patch of [{status:"pending"},{approve_now:"true"},{approve_now:1},{approve_now:false},
  {photo_id:photoId},{filename:"name.jpg"},{p_actor:actor},{object_key:objectKey}]){
  assert.equal((await f.send({...photo,...patch})).code,400);
 }
 assert.equal(f.calls.length,0);
 assert.equal(f.uploads.length,0);
 assert.deepEqual(await f.send(photo),{code:200,data:r});
 assert.equal(f.uploads.length,1);
 assert.deepEqual(f.calls.map(c=>c.name),["grrr_edit_check","grrr_edit_reserve","grrr_edit_approve_upload"]);
 assert.deepEqual(f.calls[2].args,{p_actor:actor,p_id:id,p_version:version,p_photo:photoId,p_reviewed:true});
 assert.equal(f.calls[1].args.p_sha,createHash("sha256").update(f.uploads[0].options.body).digest("hex"));
});

test("a failed write, expired session, malformed approval or stale revision cannot confirm publication",async()=>{
 const photo={...attach,approve_now:true};
 for(const [config,status] of [[{auth:401},401],[{rpc:{grrr_edit_check:{error:"forbidden"}}},403],
   [{storage:403},503],[{storage:new Error("interrupted")},503]]){
  const f=fixture(config);
  assert.equal((await f.send(photo)).code,status);
  assert.equal(f.calls.some(c=>c.name==="grrr_edit_approve_upload"),false);
  if(config.storage)assert.equal(f.calls.at(-1).args.p_uploaded,false);
 }
 for(const [result,status] of [[{status:"pending_review",version:next},503],[{status:"approved",version:next},503],
    [{status:"approved",version,has_pending_photo:false},503],[{error:"stale"},409],
    [{error:"forbidden"},403],[new Error("response lost"),503]]){
  const f=fixture({rpc:{grrr_edit_approve_upload:result}});
  assert.equal((await f.send(photo)).code,status);
  assert.equal(f.calls.at(-1).name,"grrr_edit_approve_upload");
  assert.equal(f.uploads.length,1);
 }
});

test("a moderator photo that expands during re-encoding gets one reservation for its resized bytes",async()=>{
 const sizes=[];
 const codec={
  decode:()=>({width:2,height:2,data:new Uint8Array(16),comments:["private"]}),
  encode(image){
   assert.deepEqual(Object.keys(image).sort(),["data","height","width"]);
   sizes.push(image.width);
   return {data:image.width>1?new Uint8Array(512001):Uint8Array.of(255,216,1,255,217)};
  }
 };
 const f=fixture({codec});
 assert.equal((await f.send(attach)).code,200);
 assert.deepEqual(sizes,[2,1]);
 assert.deepEqual(f.calls.map(call=>call.name),["grrr_edit_check","grrr_edit_reserve","grrr_edit_finish"]);
 assert.equal(f.uploads.length,1);
 assert.equal(f.calls[1].args.p_bytes,5);
 assert.equal(f.calls[1].args.p_sha,createHash("sha256").update(f.uploads[0].options.body).digest("hex"));
});

test("one explicit linked decision checks both versions, actor and exact image in one RPC",async()=>{
 const update={action:"approve_update",id,version,status:"pending",target_id:next,
  target_version:photoId,photo_id:photoId,reviewed:true,fields};
 const f=fixture({rpc:{grrr_approve_update:{status:"approved",object_key:objectKey}}});
 for(const patch of [{status:"published"},{target_id:id},{target_version:"bad"},{reviewed:false},
    {photo_id:undefined},{photo_id:"bad"},{p_actor:actor},{fields:{...fields,flags:[]}},
    {fields:{...fields,observed_on:"bad"}},{photo:btoa("bytes")}]){
  assert.equal((await f.send({...update,...patch})).code,400);
 }
 assert.equal(f.calls.length,0);
 assert.deepEqual(await f.send(update),{code:200,data:{status:"approved"}});
 assert.deepEqual(f.calls,[{name:"grrr_approve_update",args:{p_actor:actor,p_id:id,p_version:version,
  p_target_id:next,p_target_version:photoId,p_photo:photoId,p_reviewed:true,p_fields:fields}}]);
 assert.equal(f.uploads.length,0);
 assert.equal((await f.send({...update,photo_id:null})).code,200);
 assert.equal(f.calls[1].args.p_photo,null);
 for(const [error,status] of [["forbidden",403],["stale",409],["busy",409],["invalid",400]]){
  const stale=fixture({rpc:{grrr_approve_update:{error}}});
  assert.equal((await stale.send(update)).code,status);
  assert.equal(stale.calls.length,1);
 }
 const denied=fixture({auth:401});
 assert.equal((await denied.send(update)).code,401);assert.equal(denied.calls.length,0);
});

test("one new observation and one exact photo use only the combined approval RPC",async()=>{
 const body={action:"approve_observation",id,version,status:"pending",photo_id:photoId,reviewed:true,fields};
 const f=fixture({rpc:{grrr_approve_observation:{status:"approved",object_key:objectKey}}});
 for(const patch of [{status:"published"},{target_id:next},{photo_id:null},{photo_id:undefined},
  {photo_id:"bad"},{reviewed:false},{reviewed:1},{p_actor:actor},{version:"stale"},{fields:{...fields,flags:["private"]}},
  {fields:{...fields,activity:"other",description:""}},{fields:{...fields,observed_on:"bad"}},{photo:"unreviewed"}]){
  assert.equal((await f.send({...body,...patch})).code,400);
 }
 assert.equal(f.calls.length,0);
 const edits={...fields,position:"West shoulder",description:"Rut in road."};
 assert.deepEqual(await f.send({...body,fields:edits}),{code:200,data:{status:"approved"}});
 assert.deepEqual(f.calls,[{name:"grrr_approve_observation",args:{p_actor:actor,p_id:id,
  p_version:version,p_photo:photoId,p_reviewed:true,p_fields:edits}}]);
 assert.equal(f.uploads.length,0);
 for(const [res,code] of [[{error:"forbidden"},403],[{error:"stale"},409],[{error:"busy"},409],
   [{error:"invalid"},400],[{status:"published"},503],[new Error("network"),503]]){
  const failed=fixture({rpc:{grrr_approve_observation:res}});
  assert.equal((await failed.send(body)).code,code);
  assert.deepEqual(failed.calls.map(c=>c.name),["grrr_approve_observation"]);
 }
 const denied=fixture({auth:401});
 assert.equal((await denied.send(body)).code,401);
 assert.equal(denied.calls.length,0);
});

test("first photo approval on published text never retries as a replacement or edits the report",async()=>{
 const {segment_id,observed_on,description}=fields;
 const snapshot={segment_id,observed_on,description};
 const action={action:"approve_first_photo",id,photo_id:photoId,reviewed:true,fields:snapshot};
 const f=fixture({rpc:{grrr_approve_first_photo:{status:"approved",object_key:objectKey}}});
 for(const patch of [{id:null},{photo_id:null},{reviewed:false},{p_actor:actor},{fields},{fields:{segment_id}}]){
  assert.equal((await f.send({...action,...patch})).code,400);
 }
 assert.equal(f.calls.length,0);
 assert.deepEqual(await f.send(action),{code:200,data:{status:"approved"}});
 assert.deepEqual(f.calls,[{name:"grrr_approve_first_photo",args:{p_actor:actor,p_id:id,
   p_photo:photoId,p_reviewed:true,p_fields:snapshot}}]);
 const stale=fixture({rpc:{grrr_approve_first_photo:{error:"stale"}}});
 assert.equal((await stale.send(action)).code,409);
 assert.equal(stale.calls.length,1);
});
