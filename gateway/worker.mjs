import {MAX_BODY,origin,networkKey,sign,sha256,envelope,readBounded} from "../backend/gateway-protocol.mjs";
import {notifyModerator} from "./moderator-notification.mjs";
import {pushProbe} from "./push-probe.mjs";
const cors={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Cache-Control":"no-store","Vary":"Origin","Content-Type":"application/json"};
const reply=(status,code)=>new Response(JSON.stringify({status:code}),{status,headers:cors});
export default {async fetch(req,env,ctx){
 const url=new URL(req.url);if(url.pathname==="/internal/push-check")return pushProbe(req,env);
 if(url.pathname!=="/submit")return reply(404,"not_found");
 if(req.headers.get("Origin")!==origin)return reply(403,"origin_not_allowed");
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply(405,"method_not_allowed");
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type")||""))return reply(415,"json_required");
 // CF-Connecting-IP is supplied by the Cloudflare edge. Do not accept caller-supplied forwarding headers.
 const ip=networkKey(req.headers.get("CF-Connecting-IP"));if(!ip)return reply(503,"gateway_network_unavailable");
 if(!env.GRRR_RATE_LIMIT||!env.GRRR_GLOBAL_LIMIT||!env.GRRR_GATEWAY_SECRET||!env.GRRR_ANON_JWT||!env.GRRR_PUBLISHABLE_KEY)return reply(503,"gateway_configuration_unavailable");
 let stage="signing";
 try{
  const network=await sign(env.GRRR_GATEWAY_SECRET,"GRRR-NETWORK-V1\n"+new Date().toISOString().slice(0,10)+"\n"+ip);
  stage="rate_limit";
  if(!(await env.GRRR_RATE_LIMIT.limit({key:network})).success||!(await env.GRRR_GLOBAL_LIMIT.limit({key:"grrr"})).success)return reply(429,"rate_limited");
  stage="body";
  let bytes;try{bytes=await readBounded(req,MAX_BODY);}catch(e){return reply(e.message==="body_too_large"?413:400,e.message);}
  stage="signing";
  const ts=String(Date.now()),nonce=crypto.randomUUID().replace(/-/g,""),digest=await sha256(bytes),signature=await sign(env.GRRR_GATEWAY_SECRET,envelope(ts,nonce,network,digest));
  stage="upstream";
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),25000);
  try{
  const r=await fetch("https://loocovbqmvypvsjzdflu.supabase.co/functions/v1/grrr-intake",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",apikey:env.GRRR_PUBLISHABLE_KEY,Authorization:"Bearer "+env.GRRR_ANON_JWT,"x-grrr-ts":ts,"x-grrr-nonce":nonce,"x-grrr-network":network,"x-grrr-digest":digest,"x-grrr-signature":signature},body:bytes.buffer,redirect:"manual",signal:controller.signal});
  let d;try{d=await r.json();}catch{return reply(503,"gateway_upstream_http_"+r.status);}
  if(typeof d?.status!=="string")return reply(503,"gateway_upstream_http_"+r.status);
  if(r.status===202&&["received_pending_review","received_text_only_photo_failed"].includes(d.status)){
   // Forward only the trusted intake reference to Pushover. The new
   // public response below copies neither upstream headers nor extra data.
   ctx.waitUntil(notifyModerator(env,{reviewId:r.headers.get("X-GRRR-Review-Id")}));
  }
  return reply(r.status,d.status);
  }finally{clearTimeout(timeout);}
 }catch(e){const kind=e?.name==="AbortError"?"timeout":e?.name==="TypeError"?"transport":"error";console.warn("GRRR gateway stage failed:",stage,kind);return reply(503,"gateway_"+stage+"_"+kind);}
}};
