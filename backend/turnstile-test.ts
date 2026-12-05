export {};
const origin="https://gray-county-road-register.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Authorization, apikey, Content-Type","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
const reply=(status:number,result:string)=>new Response(JSON.stringify({status:result}),{status,headers});
Deno.serve(async(req:Request)=>{
 if(req.headers.get("Origin")!==origin)return reply(403,"origin_not_allowed");
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,"method_not_allowed");
 const secret=Deno.env.get("TURNSTILE_SECRET_KEY");
 if(!secret)return reply(503,"secret_not_configured");
 try{
  const reader=req.body?.getReader();if(!reader)return reply(400,"invalid_body");
  const decoder=new TextDecoder("utf-8",{fatal:true});let text="",size=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();return reply(413,"body_too_large");}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}
  const body=JSON.parse(text);if(!body||Object.keys(body).length!==1||typeof body.challenge!=="string"||!body.challenge||body.challenge.length>2048)return reply(400,"invalid_body");
  const r=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:new URLSearchParams({secret,response:body.challenge}),signal:AbortSignal.timeout(8000)});
  if(!r.ok)return reply(503,"verification_unavailable");
  const d=await r.json();
  if(!d.success){if(d["error-codes"]?.some((e:string)=>["missing-input-secret","invalid-input-secret"].includes(e)))return reply(503,"secret_invalid");return reply(403,"challenge_rejected");}
  const t=Date.parse(d.challenge_ts);
  if(d.hostname!==origin.slice(8)||d.action!=="grrr_observation"||!Number.isFinite(t)||Date.now()-t>300000||t-Date.now()>30000)return reply(403,"challenge_context_invalid");
  return reply(200,"verified");
 }catch{return reply(503,"verification_unavailable");}
});
