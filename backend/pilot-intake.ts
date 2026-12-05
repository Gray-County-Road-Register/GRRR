import {validate, fingerprintInput} from "./validation.mjs";
import jpeg from "npm:jpeg-js@0.4.4";

const env=(key:string)=>Deno.env.get(key);
const origin="https://gray-county-road-register.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization, apikey","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"};
const response=(status:number,code:string)=>new Response(JSON.stringify({status:code}),{status,headers});
const cap=720000; // one 500 KiB JPEG encoded as base64 plus bounded text
const textCap=8192;
async function readJson(req:Request):Promise<unknown>{
 const reader=req.body?.getReader();
 if(!reader)throw Error("empty");
 const chunks:Uint8Array[]=[];let size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>cap){await reader.cancel();throw Error("oversize");}chunks.push(value);}
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
function chicagoDate(){return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
async function sha256(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");}
Deno.serve(async(req:Request)=>{
 if(req.headers.get("Origin")!==origin)return response(403,"origin_not_allowed");
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return response(405,"method_not_allowed");

 const secret=env("TURNSTILE_SECRET_KEY"),base=env("SUPABASE_URL"),service=env("SUPABASE_SERVICE_ROLE_KEY");
 if(!secret||!base||!service)return response(503,"intake_unavailable");
 const access=req.headers.get("Authorization");
 if(!access)return response(401,"authentication_required");
 let actor:string;
 try{
 const auth=await fetch(base+"/auth/v1/user",{headers:{apikey:service,Authorization:access},signal:AbortSignal.timeout(8000)});
 if(!auth.ok)return response(401,"authentication_required");
 const u=await auth.json();actor=u.id;
 if(typeof actor!=="string"||! /^[0-9a-f-]{36}$/i.test(actor))return response(401,"authentication_required");
 const allowed=await fetch(base+"/rest/v1/grrr_moderators?select=user_id&user_id=eq."+actor+"&enabled=eq.true",{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(8000)});
 if(!allowed.ok)return response(503,"intake_unavailable");
 if((await allowed.json()).length!==1)return response(403,"not_authorized");
 }catch{return response(503,"intake_unavailable");}
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type")||""))return response(415,"json_required");
 const claimed=req.headers.get("Content-Length");if(claimed&&(!/^\d+$/.test(claimed)||Number(claimed)>cap))return response(413,"body_too_large");
 let input:unknown;
 try{input=await readJson(req);}catch{return response(400,"invalid_body");}
 if(!input||typeof input!=="object"||Array.isArray(input))return response(400,"invalid_fields");
 const {photo,...textInput}=input as Record<string,unknown>;
 if(new TextEncoder().encode(JSON.stringify(textInput)).byteLength>textCap)return response(413,"body_too_large");
 const checked=validate(textInput,chicagoDate());
 if(checked.error)return response(400,checked.error);
 try{
  const token=textInput.challenge as string;
  const verify=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:new URLSearchParams({secret,response:token}),signal:AbortSignal.timeout(8000)});
  if(!verify.ok)return response(503,"verification_unavailable");
  const result=await verify.json();
  if(result.success!==true||result.hostname!=="gray-county-road-register.github.io"||result.action!=="grrr_observation")return response(403,"human_verification_failed");
  const verifiedAt=Date.parse(result.challenge_ts);
  if(!Number.isFinite(verifiedAt)||Date.now()-verifiedAt>300000||verifiedAt-Date.now()>30000)return response(403,"human_verification_failed");
  const record={...checked.record,fingerprint:await sha256(fingerprintInput(checked.record)),flags:checked.flags};
  let bytes:Uint8Array|undefined;
  if(photo!==undefined){

   if(typeof photo!=="string"||photo.length>682668||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(photo))return response(400,"invalid_photo");
   bytes=Uint8Array.from(atob(photo),c=>c.charCodeAt(0));
   if(bytes.length<4||bytes.length>512000||bytes[0]!==255||bytes[1]!==216||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return response(400,"invalid_photo");
   try{
    const decoded=jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:4,maxMemoryUsageInMB:48});
    if(!decoded.width||!decoded.height||decoded.width*decoded.height>4000000)throw Error("dimensions");
    const clean=jpeg.encode(decoded,75).data;
    if(!clean.length||clean.length>512000)return response(400,"photo_too_large_after_normalization");
    bytes=new Uint8Array(clean);
   }catch{return response(400,"invalid_photo");}
   const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
   const auth={apikey:service,Authorization:"Bearer "+service};
   const reserved=await fetch(base+"/rest/v1/rpc/grrr_pilot_admit",{method:"POST",headers:{...auth,"Content-Type":"application/json"},body:JSON.stringify({p_actor:actor,p:record,p_bytes:bytes.length,p_sha:sha}),signal:AbortSignal.timeout(8000)});
   if(!reserved.ok)return response(503,"intake_unavailable");
   const item=await reserved.json();
   if(item.status==="duplicate")return response(409,"possible_duplicate");
   if(item.status==="unknown_road"||item.status==="invalid_date")return response(400,item.status);
   if(item.status==="capacity")return response(429,"capacity_reached");
   if(item.status!=="queued"||typeof item.object_key!=="string"||! /^[0-9a-f-]{36}$/.test(item.object_key.split("/")[0])||item.object_key.split("/").slice(1).join("/")!=="compressed.jpg"||! /^[0-9a-f-]{36}$/.test(item.photo_id))return response(503,"intake_closed");
   try{
    const put=await fetch(base+"/storage/v1/object/grrr-evidence/"+item.object_key,{method:"POST",headers:{...auth,"Content-Type":"image/jpeg","x-upsert":"false"},body:bytes,signal:AbortSignal.timeout(12000)});
    if(!put.ok)return response(202,"received_text_only_photo_failed");
    const finalized=await fetch(base+"/rest/v1/rpc/grrr_photo_finalize",{method:"POST",headers:{...auth,"Content-Type":"application/json"},body:JSON.stringify({p_id:item.photo_id}),signal:AbortSignal.timeout(8000)});
    if(!finalized.ok||await finalized.json()!==true)return response(202,"received_text_only_photo_failed");
    return response(202,"received_pending_review");
   }catch{return response(202,"received_text_only_photo_failed");}
  }
  const resultDb=await fetch(base+"/rest/v1/rpc/grrr_pilot_admit",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({p_actor:actor,p:record}),signal:AbortSignal.timeout(8000)});
  if(!resultDb.ok)return response(503,"intake_unavailable");
  const status=(await resultDb.json()).status;
  if(status==="queued")return response(202,"received_pending_review");
  if(status==="duplicate")return response(409,"possible_duplicate");
  if(status==="unknown_road"||status==="invalid_date")return response(400,status);
  if(status==="capacity")return response(429,"capacity_reached");
  return response(503,"intake_closed");
 }catch{return response(503,"intake_unavailable");}
});
