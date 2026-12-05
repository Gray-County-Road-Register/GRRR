const origin="https://gray-county-road-register.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Authorization, apikey, Content-Type","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function readBody(req:Request){
 const reader=req.body?.getReader();if(!reader)throw Error("body");
 const decoder=new TextDecoder("utf-8",{fatal:true});let text="",size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();throw Error("size");}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}
 const data=JSON.parse(text);if(!data||typeof data!=="object"||Array.isArray(data))throw Error("body");return data;
}
Deno.serve(async(req:Request)=>{
 if(req.headers.get("Origin")!==origin)return reply(403,{error:"origin"});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,{error:"method"});
 const base=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),token=req.headers.get("Authorization");
 if(!base||!service)return reply(503,{error:"unavailable"});
 if(!token||!/^Bearer [^\s]+$/i.test(token))return reply(401,{error:"authentication_required"});
 try{
  const auth=await fetch(base+"/auth/v1/user",{headers:{apikey:service,Authorization:token},signal:AbortSignal.timeout(8000)});
  if(auth.status===401||auth.status===403)return reply(401,{error:"authentication_required"});
  if(!auth.ok)return reply(503,{error:"unavailable"});
  const user=await auth.json();if(typeof user.id!=="string"||!uuid.test(user.id))return reply(401,{error:"authentication_required"});
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type")||""))return reply(415,{error:"json_required"});
  let body;try{body=await readBody(req)}catch{return reply(400,{error:"invalid_body"})}
  let rpc:string,payload:Record<string,unknown>;
  if(body.action==="queue"){
   if(Object.keys(body).some(k=>k!=="action"))return reply(400,{error:"invalid_fields"});
   rpc="grrr_moderator_queue";payload={p_actor:user.id,p_before:null};
  }else if(body.action==="decide"){
   const keys=["action","id","decision","reason","position","description"];
   if(Object.keys(body).some(k=>!keys.includes(k))||typeof body.id!=="string"||!uuid.test(body.id)||!["published","rejected"].includes(body.decision)||typeof body.reason!=="string"||body.reason.trim().length<1||body.reason.trim().length>300)return reply(400,{error:"invalid_fields"});
   if(body.decision==="published"&&(typeof body.position!=="string"||body.position.trim().length<1||body.position.trim().length>180||typeof body.description!=="string"||body.description.length>1500))return reply(400,{error:"invalid_fields"});
   rpc="grrr_moderator_decide";payload={p_actor:user.id,p_id:body.id,p_decision:body.decision,p_reason:body.reason.trim(),p_reviewed_position:body.decision==="published"?body.position.trim():null,p_reviewed_description:body.decision==="published"?body.description:null};
  }else return reply(400,{error:"invalid_action"});
  const result=await fetch(base+"/rest/v1/rpc/"+rpc,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)});
  if(!result.ok)return reply(503,{error:"unavailable"});
  const data=await result.json();
  if(data===null||data==="forbidden")return reply(403,{error:"not_authorized"});
  if(rpc==="grrr_moderator_queue"&&Array.isArray(data))return reply(200,{records:data});
  if(data==="published"||data==="rejected")return reply(200,{status:data});
  if(data==="not_pending")return reply(409,{error:data});
  if(data==="invalid")return reply(400,{error:data});
  return reply(503,{error:"unavailable"});
 }catch{return reply(503,{error:"unavailable"});}
});
