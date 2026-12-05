const cfg=window.GRRR_CONFIG;
const message=document.getElementById("test-result"),retry=document.getElementById("test-retry");
let widget,watchdog,attempt=0,verifying=false,completed=false;
function result(msg,again=false){message.textContent=msg;retry.hidden=!again;}
function stop(){clearTimeout(watchdog);}
function fail(msg){if(completed)return;stop();result(msg,true);}
function arm(ms,msg){stop();watchdog=setTimeout(()=>fail(msg),ms);}
async function verify(challenge){
 if(verifying||completed)return;verifying=true;stop();result("Checking the server response…");const current=attempt;
 try{
 const r=await fetch(cfg.url+"/functions/v1/grrr-turnstile-test",{method:"POST",headers:{apikey:cfg.publishableKey,Authorization:"Bearer "+cfg.anonJwt,"Content-Type":"application/json"},body:JSON.stringify({challenge}),cache:"no-store",signal:AbortSignal.timeout(15000)});
 const d=await r.json();if(current!==attempt)return;
 if(r.ok&&d.status==="verified"){completed=true;result("PASS — live human verification accepted. No registry data was written.",true);}
 else fail("Verification did not pass: "+(d.status||"HTTP "+r.status));
 }catch(e){if(current===attempt)fail("Unable to reach verification server. Check your network and retry.");}finally{verifying=false;}
}
retry.addEventListener("click",()=>{if(verifying)return;attempt++;completed=false;if(widget!==undefined&&window.turnstile){try{result("Complete verification.");arm(45000,"Cloudflare challenge timed out. Open in your regular browser or retry.");window.turnstile.reset(widget);}catch{location.reload();}}else location.reload();});
function init(){
 if(!cfg?.turnstileSiteKey){fail("Public site configuration is unavailable. Refresh the page.");return;}
 result("Loading Cloudflare verification…");arm(15000,"Cloudflare script did not initialize. Open in your regular browser and check content blockers.");
 const script=document.createElement("script");script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";script.async=true;
 script.onload=()=>{try{
 if(typeof window.turnstile?.render!=="function"){fail("Cloudflare script loaded without the verification API.");return;}
 window.turnstile.ready(()=>{try{
 result("Complete verification.");arm(45000,"Cloudflare challenge timed out. Open in your regular browser or retry.");
 widget=window.turnstile.render("#test-widget",{sitekey:cfg.turnstileSiteKey,action:"grrr_observation",callback:verify,"error-callback":code=>{fail("Cloudflare verification failed (code "+String(code)+"). Check browser restrictions and widget hostname.");return true;},"expired-callback":()=>fail("Verification expired. Retry."),"timeout-callback":()=>fail("Challenge timed out. Retry."),size:"flexible"});
 }catch(e){fail("Unable to initialize verification: "+e.message);}});
 }catch(e){fail("Verification API error: "+e.message);}};
 script.onerror=()=>fail("Unable to load challenges.cloudflare.com. Try Chrome, Firefox or Safari with content blockers disabled for this site.");document.head.append(script);
}
init();
