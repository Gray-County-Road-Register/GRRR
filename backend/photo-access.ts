export {};
const origin="https://gray-county-road-register.github.io";
const cors={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Authorization, apikey, Content-Type","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Vary":"Origin"};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function safeKey(v:unknown):v is string{if(typeof v!=="string")return false;const [id,file,...extra]=v.split("/");return uuid(id)&&["compressed.jpg","original.jpg"].includes(file)&&extra.length===0;}
Deno.serve(async(req:Request)=>{
 if(req.headers.get("Origin")!==origin)return reply(403,{error:"origin"});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply(405,{error:"method"});
 const base=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),token=req.headers.get("Authorization");
 if(!base||!service)return reply(503,{error:"unavailable"});
 const headers={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
 async function rpc(name:string,body:unknown){const r=await fetch(base+"/rest/v1/rpc/"+name,{method:"POST",headers,body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("rpc");return r.json();}
 async function image(key:unknown,publicOnly=false){
  if(!safeKey(key)||publicOnly&&!key.endsWith("/compressed.jpg"))return reply(404,{error:"not_found"});
  const r=await fetch(base+"/storage/v1/object/authenticated/grrr-evidence/"+key,{headers,signal:AbortSignal.timeout(10000)});
  if(!r.ok)return reply(404,{error:"not_found"});
  const bytes=await r.arrayBuffer();if(bytes.byteLength>12582912||bytes.byteLength<4)return reply(503,{error:"invalid_object"});
  return new Response(bytes,{headers:{...cors,"Content-Type":"image/jpeg","Content-Disposition":"inline"}});
 }
 try{
  const reader=req.body?.getReader();if(!reader)return reply(400,{error:"body"});
  let size=0,txt="";const dec=new TextDecoder("utf-8",{fatal:true});
  try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();return reply(413,{error:"size"});}txt+=dec.decode(value,{stream:true});}txt+=dec.decode();}finally{reader.releaseLock();}
  const body=JSON.parse(txt);if(!body||typeof body!=="object"||Array.isArray(body))return reply(400,{error:"body"});
  if(body.action==="public"){
   if(!uuid(body.submission_id))return reply(400,{error:"id"});
   return await image(await rpc("grrr_photo_public_key",{p_submission:body.submission_id}),true);
  }
  if(!token||!/^Bearer [^\s]+$/i.test(token))return reply(401,{error:"authentication_required"});
  const auth=await fetch(base+"/auth/v1/user",{headers:{apikey:service,Authorization:token},signal:AbortSignal.timeout(8000)});
  if(!auth.ok)return reply(401,{error:"authentication_required"});
  const user=await auth.json();if(!uuid(user.id))return reply(401,{error:"authentication_required"});
  const queue=await rpc("grrr_photo_queue",{p_actor:user.id});if(queue===null)return reply(403,{error:"not_authorized"});
  if(body.action==="queue")return reply(200,{records:queue});
  if(body.action==="view"&&uuid(body.id))return await image(await rpc("grrr_photo_moderator_key",{p_actor:user.id,p_id:body.id}));
  if(body.action==="review"&&uuid(body.id)&&typeof body.approve==="boolean"&&typeof body.preserve==="boolean"&&typeof body.reason==="string"&&body.reason.trim().length>=1&&body.reason.length<=300){
   const result=await rpc("grrr_review_photo",{p_actor:user.id,p_id:body.id,p_approve:body.approve,p_preserve:body.preserve,p_reason:body.reason.trim()});
   return reply(result==="approved"||result==="rejected"?200:409,{status:result});
  }
  // A bounded manual purge; no direct SQL deletion of Storage objects.
  if(body.action==="purge"){
   const claims=await rpc("grrr_photo_purge_claim",{p_actor:user.id});if(claims===null)return reply(403,{error:"not_authorized"});
   let deleted=0,failed=0;
   for(const item of claims){
    if(!uuid(item.id)||!safeKey(item.object_key)){failed++;continue;}
    try{
     const r=await fetch(base+"/storage/v1/object/grrr-evidence",{method:"DELETE",headers,body:JSON.stringify({prefixes:[item.object_key]}),signal:AbortSignal.timeout(8000)});
     if(!r.ok){failed++;continue;}
     const check=await fetch(base+"/storage/v1/object/authenticated/grrr-evidence/"+item.object_key,{headers,signal:AbortSignal.timeout(8000)});
     if(check.status!==404){if(check.body)await check.body.cancel();failed++;continue;}
     if(await rpc("grrr_photo_purge_complete",{p_id:item.id})===true)deleted++;else failed++;
    }catch{failed++;}
   }
   return reply(200,{deleted,failed});
  }
  return reply(400,{error:"invalid_action"});
 }catch{return reply(503,{error:"unavailable"});}
});
