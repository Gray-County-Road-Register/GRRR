// Operations-only diagnostic, isolated from the submission and review paths.
// It accepts no message, destination, report ID or custom URL.
import {verify} from "../backend/gateway-protocol.mjs";
import {notifyModerator,checkLiveDestination} from "./moderator-notification.mjs";
export async function pushProbe(req,env) {
  const deny=()=>new Response(null,{status:404});
  const ts=req.headers.get("x-grrr-time");
  const proof=req.headers.get("x-grrr-proof");
  const mode=req.headers.get("x-grrr-mode");
  if(req.method!=="POST"||req.headers.has("origin")||!env.GRRR_GATEWAY_SECRET||
    !["ready","test"].includes(mode)||!/^\d{13}$/.test(ts||"")||Math.abs(Date.now()-Number(ts))>30000||
    !await verify(env.GRRR_GATEWAY_SECRET,"GRRR-PUSH-V1\n"+mode+"\n"+ts,proof))return deny();
  const reply=(result,status=200)=>Response.json({result},{status,headers:{"Cache-Control":"no-store"}});
  if(!env.GRRR_PUSHOVER_USER_KEY||!env.GRRR_PUSHOVER_APP_TOKEN)return reply("unconfigured",503);
  if(mode==="ready"){
    const result=await checkLiveDestination(env);
    return reply(result,result==="ready"?200:502);
  }
  if(!env.GRRR_PUSH_TEST_LIMIT||!(await env.GRRR_PUSH_TEST_LIMIT.limit({key:"test"})).success)return reply("limited",429);
  const result=await notifyModerator(env,{test:true});
  return reply(result,result==="accepted"?200:502);
}
