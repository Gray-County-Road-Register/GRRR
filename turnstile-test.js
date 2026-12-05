"use strict";
const cfg=window.GRRR_CONFIG;
const status=document.getElementById("test-result"),retry=document.getElementById("test-retry");
let widget;
function result(msg,again=false){status.textContent=msg;retry.hidden=!again;}
async function verify(challenge){
 result("Checking the server response…");
 try{
 const r=await fetch(cfg.url+"/functions/v1/grrr-turnstile-test",{method:"POST",headers:{apikey:cfg.publishableKey,Authorization:"Bearer "+cfg.anonJwt,"Content-Type":"application/json"},body:JSON.stringify({challenge}),cache:"no-store",signal:AbortSignal.timeout(15000)});
 const d=await r.json();
 if(r.ok&&d.status==="verified")result("PASS — live human verification accepted. No registry data was written.",true);
 else result("Verification did not pass: "+(d.status||"HTTP "+r.status),true);
 }catch{result("Unable to reach verification server.",true);}
}
retry.addEventListener("click",()=>{if(widget!==undefined){result("Complete verification.");window.turnstile.reset(widget);}else location.reload();});
if(!cfg.turnstileSiteKey)result("Public site key is missing.");
else{const script=document.createElement("script");script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";script.async=true;script.onload=()=>window.turnstile.ready(()=>{try{widget=window.turnstile.render("#test-widget",{sitekey:cfg.turnstileSiteKey,action:"grrr_observation",callback:verify,"error-callback":()=>result("Widget verification failed.",true),"expired-callback":()=>result("Verification expired.",true)});result("Complete verification.");}catch{result("Unable to initialize verification.",true);}});script.onerror=()=>result("Unable to load Cloudflare verification.",true);document.head.append(script);}
