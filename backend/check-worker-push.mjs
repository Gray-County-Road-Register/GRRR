// Run only from the protected main deployment. No public submission or key in URLs.
import {sign} from "./gateway-protocol.mjs";
const url="https://grrr-intake-gateway.chrisc-6f7.workers.dev/internal/push-check";
const secret=process.env.GRRR_GATEWAY_SECRET;
async function probe(mode) {
  const ts=String(Date.now());
  const proof=await sign(secret,"GRRR-PUSH-V1\n"+mode+"\n"+ts);
  const r=await fetch(url,{method:"POST",headers:{"x-grrr-time":ts,"x-grrr-proof":proof,"x-grrr-mode":mode},
    redirect:"error",signal:AbortSignal.timeout(14000)});
  const value=await r.json().catch(()=>({}));
  return ["ready","accepted","unconfigured","quota","limited","temporary","unconfirmed","rejected"].includes(value.result)?value.result:"unavailable";
}
let ready;
for(let i=0;i<5;i++){
  if(i)await new Promise(r=>setTimeout(r,4000));
  ready=await probe("ready").catch(()=>"unavailable");
  if(ready!=="unavailable")break;
}
if(ready!=="ready")throw Error("Deployed push configuration: "+ready);
console.log("Live Worker confirmed an active destination directly with Pushover.");
if(process.env.GRRR_TEST_PUSH==="true"){
  // Never repeat a test automatically, including on ambiguous HTTP failures.
  const status=await probe("test").catch(()=>"unconfirmed");
  if(status!=="accepted")throw Error("GRRR test alert status: "+status);
  console.log("Pushover accepted the single GRRR test from the live Worker. Check the device inbox.");
}
