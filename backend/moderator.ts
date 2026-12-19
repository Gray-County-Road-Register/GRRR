import jpeg from "npm:jpeg-js@0.4.4";
import {normalizePhoto} from "./normalize-photo.mjs";
import {validate} from "./validation.mjs";

const origin="https://gray-county-road-register.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Authorization, apikey, Content-Type","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
const invalid=()=>reply(400,{error:"invalid_fields"});
const unavailable=()=>reply(503,{error:"unavailable"});
const isId=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
type Fields=Record<string,unknown>;
type Rpc=(name:string,payload:Fields)=>Promise<unknown>;
const isObject=(value:unknown):value is Fields=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const only=(body:Fields,keys:string[])=>Object.keys(body).every(key=>keys.includes(key));
const editable=["segment_id","observed_on","category","condition","position","description","activity","severity"];
const textLimit=8192, photoLimit=512000, encodedLimit=Math.ceil(photoLimit/3)*4;
const chicagoDay=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"});

async function readBody(req:Request):Promise<Fields>{
 const reader=req.body?.getReader();
 if(!reader)throw Error("body");
 const decoder=new TextDecoder("utf-8",{fatal:true});
 let text="",size=0;
 try{
  while(true){
   const {value,done}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>textLimit+encodedLimit){await reader.cancel();throw Error("size");}
   text+=decoder.decode(value,{stream:true});
  }
  text+=decoder.decode();
 }finally{reader.releaseLock();}
 const data=JSON.parse(text);
 if(!isObject(data)||(data.action!=="attach"&&size>textLimit))throw Error("body");
 return data;
}

// Only return known results. Storage paths, user IDs and upstream error details
// must stay on the server.
function rpcError(result:unknown):Response|null{
 if(result===null||result==="forbidden")return reply(403,{error:"not_authorized"});
 if(!isObject(result)||!("error" in result))return null;
 switch(result.error){
  case "forbidden":return reply(403,{error:"not_authorized"});
  case "stale":case "busy":return reply(409,{error:result.error});
  case "invalid":case "unknown_road":return reply(400,{error:result.error});
  case "capacity":return reply(429,{error:"capacity"});
  case "photo_upload_closed":return reply(503,{error:"photo_upload_closed"});
  default:return unavailable();
 }
}

// Accept only the versioned public result shown in the update card. The
// transaction rechecks the stored proposal, target and private photo together.
async function approveUpdate(body:Fields,target:Fields,rpc:Rpc){
 if(!only(body,["action","id","status","version","target_id","target_version","photo_id","reviewed","fields"])||
    body.status!=="pending"||body.reviewed!==true||!isId(body.target_id)||!isId(body.target_version)||
    body.target_id.toLowerCase()===String(body.id).toLowerCase()||
    (body.photo_id!==null&&!isId(body.photo_id)))return invalid();
 const fields=body.fields;
 if(!isObject(fields)||!only(fields,editable)||!editable.every(key=>typeof fields[key]==="string"))return invalid();
 const checked=validate({...fields,attested:true,challenge:"moderator"},chicagoDay.format(new Date()));
 if(checked.error||!checked.record)return reply(400,{error:checked.error||"invalid_fields"});
 const result=await rpc("grrr_approve_update",{
  p_actor:target.p_actor,p_id:target.p_id,p_version:target.p_version,
  p_target_id:body.target_id,p_target_version:body.target_version,
  p_photo:body.photo_id,p_reviewed:true,p_fields:fields
 });
 const error=rpcError(result);
 if(error)return error;
 return isObject(result)&&result.status==="approved"?reply(200,{status:"approved"}):unavailable();
}

// One authenticated transition. Never publish the text as a fallback if
// the image has changed, expired, or cannot be approved.
async function approveObservation(body:Fields,target:Fields,rpc:Rpc){
 if(!only(body,["action","id","status","version","photo_id","reviewed","fields"])||
    body.status!=="pending"||body.reviewed!==true||!isId(body.photo_id))return invalid();
 const fields=body.fields;
 if(!isObject(fields)||!only(fields,editable)||!editable.every(key=>typeof fields[key]==="string"))return invalid();
 const checked=validate({...fields,attested:true,challenge:"moderator"},chicagoDay.format(new Date()));
 if(checked.error||!checked.record)return reply(400,{error:checked.error||"invalid_fields"});
 const result=await rpc("grrr_approve_observation",{
  p_actor:target.p_actor,p_id:target.p_id,p_version:target.p_version,
  p_photo:body.photo_id,p_reviewed:true,p_fields:checked.record
 });
 const error=rpcError(result);
 if(error)return error;
 return isObject(result)&&result.status==="approved"?reply(200,{status:"approved"}):unavailable();
}

async function save(body:Fields,target:Fields,rpc:Rpc){
 const {mode,reason,reviewed,fields}=body;
 const keys=["action","id","version","status","mode","reason","reviewed"];
 if(mode!=="reject")keys.push("fields");
 if(mode==="merge")keys.push("target_id","target_version");
 if(!only(body,keys)||typeof mode!=="string"||typeof reviewed!=="boolean")return invalid();
 if(body.status==="pending"?!["draft","publish","reject","merge"].includes(mode):mode!=="correct")return invalid();
 if(["publish","correct","merge"].includes(mode)&&!reviewed)return invalid();
 if(mode==="merge"&&(!isId(body.target_id)||!isId(body.target_version)||body.target_id.toLowerCase()===String(body.id).toLowerCase()))return invalid();
 if(reason!==undefined&&typeof reason!=="string")return invalid();
 const note=typeof reason==="string"?reason.trim():"";
 if(note.length>300||note.includes("\0")||(!note&&["correct","reject","merge"].includes(mode)))return invalid();
 let record=null;
 if(mode!=="reject"){
  if(!isObject(fields)||!only(fields,editable)||!editable.every(k=>typeof fields[k]==="string"))return invalid();
  // Reuse the intake field rules. Moderators authenticate separately.
  // The two intake-only values never come from the client or enter the RPC.
  const checked=validate({...fields,attested:true,challenge:"moderator"},chicagoDay.format(new Date()));
  if(checked.error||!checked.record)return reply(400,{error:checked.error||"invalid_fields"});
  record=checked.record;
 }
 if(mode==="merge"){
  const result=await rpc("grrr_edit_merge",{
   p_actor:target.p_actor,p_id:target.p_id,p_version:target.p_version,
   p_target_id:body.target_id,p_target_version:body.target_version,
   p_reason:note,p_reviewed:reviewed,p_fields:record
  });
  const error=rpcError(result);
  if(error)return error;
  return isObject(result)&&result.status==="merged"?reply(200,{status:"merged"}):unavailable();
 }
 const result=await rpc("grrr_edit_save",{
  ...target,p_mode:mode,p_reviewed:reviewed,p_fields:record,
  p_reason:note||(mode==="draft"?"Saved for further review.":"Reviewed by moderator for public release.")
 });
 const error=rpcError(result);
 if(error)return error;
 const status=mode==="draft"?"pending":mode==="reject"?"rejected":"published";
 return isObject(result)&&result.status===status?reply(200,{status}):unavailable();
}

async function attach(body:Fields,target:Fields,rpc:Rpc,base:string,auth:Record<string,string>){
 if(!only(body,["action","id","version","status","photo","approve_now"])||typeof body.photo!=="string")return invalid();
 if(body.approve_now!==undefined&&(body.approve_now!==true||body.status!=="published"))return invalid();
 // Verify membership and the displayed revision before doing any image work.
 const check=await rpc("grrr_edit_check",target);
 const checkError=rpcError(check);
 if(checkError)return checkError;
 if(!isObject(check)||check.status!=="ok")return unavailable();
 let bytes;
 try{bytes=normalizePhoto(jpeg,body.photo);}catch{return reply(400,{error:"invalid_photo"});}
 if(!bytes||!bytes.length||bytes.length>photoLimit)return reply(400,{error:"photo_too_large_after_normalization"});
 const hash=await crypto.subtle.digest("SHA-256",bytes);
 const sha=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
 const item=await rpc("grrr_edit_reserve",{...target,p_bytes:bytes.length,p_sha:sha});
 const reserveError=rpcError(item);
 if(reserveError)return reserveError;
 if(!isObject(item)||item.status!=="reserved"||!isId(item.photo_id)||item.object_key!==item.photo_id+"/compressed.jpg")return unavailable();
 const finish=(uploaded:boolean)=>rpc("grrr_edit_finish",{...target,p_photo:item.photo_id,p_uploaded:uploaded});
 let uploaded=false;
 try{
  const put=await fetch(base+"/storage/v1/object/grrr-evidence/"+item.object_key,{
   method:"POST",headers:{...auth,"Content-Type":"image/jpeg","x-upsert":"false"},
   body:bytes,signal:AbortSignal.timeout(12000),redirect:"error"
  });
  uploaded=put.ok;
 }catch{/* A failed or ambiguous write remains private and eligible for cleanup. */}
 if(!uploaded){
  await finish(false).catch(()=>{});
  return reply(503,{error:"photo_upload_failed"});
 }
 // A timeout here may follow a committed transaction. Do not undo that upload.
 if(body.approve_now===true){
  // The client never supplies the storage key, reserved ID, actor or filename.
  const approved=await rpc("grrr_edit_approve_upload",{
   p_actor:target.p_actor,p_id:target.p_id,p_version:target.p_version,p_photo:item.photo_id,p_reviewed:true
  });
  const error=rpcError(approved);
  if(error)return error;
  if(!isObject(approved)||approved.status!=="approved"||!isId(approved.version)||
    approved.version===body.version||typeof approved.has_pending_photo!=="boolean")return unavailable();
  return reply(200,{status:"approved",version:approved.version,has_pending_photo:approved.has_pending_photo});
 }
 const done=await finish(true);
 const finishError=rpcError(done);
 if(finishError)return finishError;
 if(!isObject(done)||done.status!=="pending_review"||!isId(done.version))return unavailable();
 return reply(200,{status:"pending_review",version:done.version});
}

Deno.serve(async(req:Request)=>{
 if(req.headers.get("Origin")!==origin)return reply(403,{error:"origin"});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,{error:"method"});
 const base=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),token=req.headers.get("Authorization");
 if(!base||!service)return unavailable();
 if(!token||!/^Bearer [^\s]+$/i.test(token))return reply(401,{error:"authentication_required"});
 try{
  const auth=await fetch(base+"/auth/v1/user",{headers:{apikey:service,Authorization:token},signal:AbortSignal.timeout(8000),redirect:"error"});
  if(auth.status===401||auth.status===403)return reply(401,{error:"authentication_required"});
  if(!auth.ok)return unavailable();
  const user=await auth.json();
  if(!isId(user.id))return reply(401,{error:"authentication_required"});
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type")||""))return reply(415,{error:"json_required"});
  let body:Fields;
  try{body=await readBody(req);}catch{return reply(400,{error:"invalid_body"});}
  const serviceHeaders={apikey:service,Authorization:"Bearer "+service};
  const rpc:Rpc=async(name,payload)=>{
   const result=await fetch(base+"/rest/v1/rpc/"+name,{
    method:"POST",headers:{...serviceHeaders,"Content-Type":"application/json"},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(8000),redirect:"error"
   });
   if(!result.ok)throw Error("rpc");
   return result.json();
  };
  if(body.action==="review_item"){
   if(!only(body,["action","id"])||!isId(body.id))return invalid();
   const id=body.id.toLowerCase();
   const data=await rpc("grrr_review_item",{p_actor:user.id,p_id:id});
   const error=rpcError(data);
   if(error)return error;
   if(!isObject(data))return unavailable();
   const {record,photo}=data;
   if(record===null&&photo===null)return reply(200,{record:null,photo:null});
   if(!isObject(record)||record.id!==id||!isId(record.version)||
      (record.status!=="pending"&&record.status!=="published"))return unavailable();
   if(photo!==null&&(!isObject(photo)||!isId(photo.id)||photo.submission_id!==id||
      photo.parent_status!==record.status||photo.kind!=="compressed"))return unavailable();
   return reply(200,{record,photo});
  }
  if(body.action==="records"){
   if(!only(body,["action","status","before"])||(body.status!=="pending"&&body.status!=="published")||(body.before!=null&&!isId(body.before)))return invalid();
   const data=await rpc("grrr_edit_list",{p_actor:user.id,p_status:body.status,p_before:body.before??null});
   const error=rpcError(data);
   if(error)return error;
   if(!isObject(data)||!Array.isArray(data.records)||(data.next!==null&&!isId(data.next)))return unavailable();
   return reply(200,{records:data.records,next:data.next});
  }
  if(body.action==="approve_first_photo"){
   const fields=body.fields;
   if(!only(body,["action","id","photo_id","reviewed","fields"])||!isId(body.id)||
      !isId(body.photo_id)||body.reviewed!==true||!isObject(fields)||
      !only(fields,["segment_id","observed_on","description"])||typeof fields.segment_id!=="string"||
      typeof fields.observed_on!=="string"||typeof fields.description!=="string")return invalid();
   const result=await rpc("grrr_approve_first_photo",{
    p_actor:user.id,p_id:body.id,p_photo:body.photo_id,p_reviewed:true,p_fields:fields
   });
   const error=rpcError(result);
   if(error)return error;
   return isObject(result)&&result.status==="approved"?reply(200,{status:"approved"}):unavailable();
  }
  if(body.action==="save"||body.action==="attach"||body.action==="approve_update"||body.action==="approve_observation"){
   if(!isId(body.id)||!isId(body.version)||(body.status!=="pending"&&body.status!=="published"))return invalid();
   const target={p_actor:user.id,p_id:body.id,p_status:body.status,p_version:body.version};
   if(body.action==="approve_observation")return await approveObservation(body,target,rpc);
   if(body.action==="approve_update")return await approveUpdate(body,target,rpc);
   if(body.action==="save")return await save(body,target,rpc);
   return await attach(body,target,rpc,base,serviceHeaders);
  }

  // Preserve the older decision flow for consoles already open during rollout.
  let name:string,payload:Fields;
  if(body.action==="queue"){
   if(!only(body,["action"]))return invalid();
   name="grrr_moderator_queue";payload={p_actor:user.id,p_before:null};
  }else if(body.action==="decide"){
   const keys=["action","id","decision","reason","position","description"];
   if(!only(body,keys)||!isId(body.id)||(body.decision!=="published"&&body.decision!=="rejected")||typeof body.reason!=="string"||body.reason.trim().length<1||body.reason.trim().length>300)return invalid();
   if(body.decision==="published"&&(typeof body.position!=="string"||body.position.trim().length<1||body.position.trim().length>180||typeof body.description!=="string"||body.description.length>1500))return invalid();
   name="grrr_moderator_decide";
   payload={p_actor:user.id,p_id:body.id,p_decision:body.decision,p_reason:body.reason.trim(),p_reviewed_position:body.decision==="published"&&typeof body.position==="string"?body.position.trim():null,p_reviewed_description:body.decision==="published"?body.description:null};
  }else return reply(400,{error:"invalid_action"});
  const data=await rpc(name,payload);
  const error=rpcError(data);
  if(error)return error;
  if(name==="grrr_moderator_queue"&&Array.isArray(data))return reply(200,{records:data});
  if(data==="published"||data==="rejected")return reply(200,{status:data});
  if(data==="not_pending"||data==="stale")return reply(409,{error:data});
  if(data==="invalid")return reply(400,{error:data});
  return unavailable();
 }catch{return unavailable();}
});
