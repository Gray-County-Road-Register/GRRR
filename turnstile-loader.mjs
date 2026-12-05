// Cloudflare's documented explicit-render onload callback, not turnstile.ready()
let pending;
export function loadTurnstile(){
 if(pending)return pending;
 pending=new Promise((resolve,reject)=>{
  const sc=document.createElement("script");let settled=false;
  const timer=setTimeout(()=>finish(Error("Cloudflare verification script timed out.")),15000);
  function finish(error){
   if(settled)return;settled=true;clearTimeout(timer);
   if(error){sc.remove();reject(error);}else resolve(window.turnstile);
  }
  window.grrrTurnstileLoaded=()=>{if(typeof window.turnstile?.render!=="function")finish(Error("Cloudflare verification API unavailable."));else finish();};
  sc.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=grrrTurnstileLoaded";
  sc.async=true;
  sc.onerror=()=>finish(Error("Cloudflare verification script could not load."));
  document.head.append(sc);
 }).catch(e=>{pending=undefined;throw e;});
 return pending;
}
