import {checkEnvelope,readBounded,sha256 as hashBody} from "./gateway-protocol.mjs";
import {validate, fingerprintInput} from "./validation.mjs";
import jpeg from "npm:jpeg-js@0.4.4";

const env=(key:string)=>Deno.env.get(key);
const origin="https://gray-county-road-register.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization, apikey","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"};
const response=(status:number,code:string)=>new Response(JSON.stringify({status:code}),{status,headers});
const cap=720000; // one 500 KiB JPEG encoded as base64 plus bounded text
const textCap=8192;
function chicagoDate(){return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
async function sha256(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");}
Deno.serve(async(req:Request)=>{
 if(req.headers.get("Origin")!==origin)return response(403,"origin_not_allowed");
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return response(405,"method_not_allowed");
 const secret=env("TURNSTILE_SECRET_KEY"),base=env("SUPABASE_URL"),service=env("SUPABASE_SERVICE_ROLE_KEY"),gateway=env("GRRR_GATEWAY_SECRET");
 if(!secret||base!=="https://loocovbqmvypvsjzdflu.supabase.co"||!service||!gateway||! /^[0-9a-f]{64}$/.test(gateway))return response(503,"intake_unavailable");
 let proof;try{proof=await checkEnvelope(req,gateway);}catch{return response(503,"intake_unavailable");}if(!proof)return response(403,"gateway_required");
 if(env("GRRR_EMERGENCY_STOP")==="true")return response(503,"intake_closed");
 let control;
 try{const status=await fetch(base+"/rest/v1/rpc/grrr_intake_state",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:"{}",signal:AbortSignal.timeout(5000)});if(!status.ok)return response(503,"intake_unavailable");control=await status.json();}catch{return response(503,"intake_unavailable");}
 if(control?.enabled!==true)return response(503,"intake_closed");
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type")||""))return response(415,"json_required");
 const claimed=req.headers.get("Content-Length");if(claimed&&(!/^\d+$/.test(claimed)||Number(claimed)>cap))return response(413,"body_too_large");
 let input:unknown;
 try{const bytes=await readBounded(req,cap);if(await hashBody(bytes)!==proof.digest)return response(403,"gateway_required");input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{return response(400,"invalid_body");}
 if(!input||typeof input!=="object"||Array.isArray(input))return response(400,"invalid_fields");
 const {photo,...textInput}=input as Record<string,unknown>;
 if(new TextEncoder().encode(JSON.stringify(textInput)).byteLength>textCap)return response(413,"body_too_large");
 const checked=validate(textInput,chicagoDate(),photo!==undefined);
 if(checked.error)return response(400,checked.error);
 try{
  const admitted=await fetch(base+"/rest/v1/rpc/grrr_ingress_admit",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({p_nonce:proof.nonce,p_network:proof.network}),signal:AbortSignal.timeout(8000)});
  if(!admitted.ok)return response(503,"intake_unavailable");const gate=await admitted.json();if(gate==="rate_limited")return response(429,"rate_limited");if(gate==="replay")return response(409,"gateway_replay");if(gate!=="allowed")return response(403,"gateway_required");
  const token=textInput.challenge as string;
  const verify=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:new URLSearchParams({secret,response:token}),signal:AbortSignal.timeout(8000)});
  if(!verify.ok)return response(503,"verification_unavailable");
  const result=await verify.json();
  if(result.success!==true||result.hostname!=="gray-county-road-register.github.io"||result.action!=="grrr_observation")return response(403,"human_verification_failed");
  const verifiedAt=Date.parse(result.challenge_ts);
  if(!Number.isFinite(verifiedAt)||Date.now()-verifiedAt>300000||verifiedAt-Date.now()>30000)return response(403,"human_verification_failed");
  let bytes:Uint8Array|undefined;
  if(photo!==undefined){
   if(control.photo_enabled!==true)return response(503,"photo_upload_closed");
   if(typeof photo!=="string"||photo.length>682668||photo.length%4!==0||! /^[A-Za-z0-9+/]+={0,2}$/.test(photo))return response(400,"invalid_photo");
   bytes=Uint8Array.from(atob(photo),c=>c.charCodeAt(0));
   if(bytes.length<4||bytes.length>512000||bytes[0]!==255||bytes[1]!==216||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return response(400,"invalid_photo");
   try{
    const {width,height,data}=jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:4,maxMemoryUsageInMB:48});
    if(!width||!height||width*height>4000000)throw Error("dimensions");
    // Pass only pixels, never the source GPS tags or comments.
    const clean=jpeg.encode({width,height,data},75).data;
    if(!clean.length||clean.length>512000)return response(400,"photo_too_large_after_normalization");
    bytes=new Uint8Array(clean);
   }catch{return response(400,"invalid_photo");}
   const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
   const record={...checked.record,fingerprint:await sha256(fingerprintInput(checked.record,sha)),flags:checked.flags};
   const auth={apikey:service,Authorization:"Bearer "+service};
   const reserved=await fetch(base+"/rest/v1/rpc/grrr_enqueue_photo",{method:"POST",headers:{...auth,"Content-Type":"application/json"},body:JSON.stringify({p:record,p_bytes:bytes.length,p_sha:sha}),signal:AbortSignal.timeout(8000)});
   if(!reserved.ok)return response(503,"intake_unavailable");
   const item=await reserved.json();
   if(item.status==="duplicate")return response(409,"possible_duplicate");
   if(item.status==="unknown_road"||item.status==="invalid_date"||item.status==="invalid_update")return response(400,item.status);
   if(item.status==="capacity")return response(429,"capacity_reached");
   if(item.status==="photo_upload_closed")return response(503,"photo_upload_closed");
   if(item.status!=="queued"||typeof item.object_key!=="string"||! /^[0-9a-f-]{36}$/.test(item.object_key.split("/")[0])||item.object_key.split("/").slice(1).join("/")!=="compressed.jpg"||! /^[0-9a-f-]{36}$/.test(item.photo_id))return response(503,"intake_closed");
   try{
    const put=await fetch(base+"/storage/v1/object/grrr-evidence/"+item.object_key,{method:"POST",headers:{...auth,"Content-Type":"image/jpeg","x-upsert":"false"},body:bytes,signal:AbortSignal.timeout(12000)});
    if(!put.ok)return response(202,"received_text_only_photo_failed");
    const finalized=await fetch(base+"/rest/v1/rpc/grrr_photo_finalize",{method:"POST",headers:{...auth,"Content-Type":"application/json"},body:JSON.stringify({p_id:item.photo_id}),signal:AbortSignal.timeout(8000)});
    if(!finalized.ok||await finalized.json()!==true)return response(202,"received_text_only_photo_failed");
    return response(202,"received_pending_review");
   }catch{return response(202,"received_text_only_photo_failed");}
  }
  const record={...checked.record,fingerprint:await sha256(fingerprintInput(checked.record)),flags:checked.flags};
  const resultDb=await fetch(base+"/rest/v1/rpc/grrr_enqueue",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({p:record}),signal:AbortSignal.timeout(8000)});
  if(!resultDb.ok)return response(503,"intake_unavailable");
  const status=await resultDb.json();
  if(status==="queued")return response(202,"received_pending_review");
  if(status==="duplicate")return response(409,"possible_duplicate");
  if(status==="unknown_road"||status==="invalid_date"||status==="invalid_update")return response(400,status);
  if(status==="capacity")return response(429,"capacity_reached");
  return response(503,"intake_closed");
 }catch{return response(503,"intake_unavailable");}
});
