import {validate, fingerprintInput} from "./validation.mjs";

const env=(key:string)=>Deno.env.get(key);
const origin="https://gray-county-road-register.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization, apikey","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"};
const response=(status:number,code:string)=>new Response(JSON.stringify({status:code}),{status,headers});
const cap=8192;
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
 if(env("GRRR_INTAKE_ENABLED")!=="true")return response(503,"intake_closed");
 const secret=env("TURNSTILE_SECRET_KEY"),base=env("SUPABASE_URL"),service=env("SUPABASE_SERVICE_ROLE_KEY");
 if(!secret||!base||!service)return response(503,"intake_unavailable");
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type")||""))return response(415,"json_required");
 const claimed=req.headers.get("Content-Length");if(claimed&&(!/^\d+$/.test(claimed)||Number(claimed)>cap))return response(413,"body_too_large");
 let input:unknown;
 try{input=await readJson(req);}catch{return response(400,"invalid_body");}
 const checked=validate(input,chicagoDate());
 if(checked.error)return response(400,checked.error);
 try{
  const token=(input as {challenge:string}).challenge;
  const verify=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:new URLSearchParams({secret,response:token}),signal:AbortSignal.timeout(8000)});
  if(!verify.ok)return response(503,"verification_unavailable");
  const result=await verify.json();
  if(result.success!==true||result.hostname!=="gray-county-road-register.github.io"||result.action!=="grrr_observation")return response(403,"human_verification_failed");
  const verifiedAt=Date.parse(result.challenge_ts);
  if(!Number.isFinite(verifiedAt)||Date.now()-verifiedAt>300000||verifiedAt-Date.now()>30000)return response(403,"human_verification_failed");
  const record={...checked.record,fingerprint:await sha256(fingerprintInput(checked.record)),flags:checked.flags};
  const resultDb=await fetch(base+"/rest/v1/rpc/grrr_enqueue",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({p:record}),signal:AbortSignal.timeout(8000)});
  if(!resultDb.ok)return response(503,"intake_unavailable");
  const status=await resultDb.json();
  if(status==="queued")return response(202,"received_pending_review");
  if(status==="duplicate")return response(409,"possible_duplicate");
  if(status==="unknown_road"||status==="invalid_date")return response(400,status);
  if(status==="capacity")return response(429,"capacity_reached");
  return response(503,"intake_closed");
 }catch{return response(503,"intake_unavailable");}
});
