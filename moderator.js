"use strict";
const $=id=>document.getElementById(id),cfg=window.GRRR_CONFIG;
let token=null,busy=false;const photoUrls=new Set();
const status=s=>{$("status").textContent=s;};
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;};
async function request(path,body,access){
 const res=await fetch(cfg.url+path,{method:"POST",headers:{apikey:cfg.publishableKey,"Content-Type":"application/json",...(access?{Authorization:"Bearer "+access}:{})},body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw new Error(res.status===401?"Authentication expired or invalid.":res.status===403?"Account is not authorized.":res.status===409?"This submission has already been reviewed.":"Request failed ("+res.status+").");
 return res.json();
}
function clearPhotos(){for(const u of photoUrls)URL.revokeObjectURL(u);photoUrls.clear();$("photo-queue").replaceChildren();$("photo-status").textContent="";}
function clear(){clearPhotos();token=null;$("password").value="";$("queue").replaceChildren();$("console").hidden=true;$("login").hidden=false;}
async function run(work){if(busy)return;busy=true;try{await work();}catch(e){if(/Authentication expired|not authorized/.test(e.message))clear();status(e.message||"Request failed.");}finally{busy=false;}}
function render(records){const q=$("queue");q.replaceChildren();if(!records.length){q.append(el("p","No pending submissions."));return;}
 for(const r of records){const card=el("article");card.className="panel";card.append(el("h3",r.segment_id+" · "+r.observed_on),el("p",r.category+" · "+r.condition+" · "+r.activity+" · "+r.severity),el("p","Review flags: "+(r.flags||[]).join(", ")));
 const form=el("form"),position=el("input"),description=el("textarea"),reason=el("textarea"),reviewed=el("input"),approve=el("button","Publish reviewed record"),reject=el("button","Reject");
 position.value=r.position;position.maxLength=180;position.required=true;description.value=r.description;description.maxLength=1500;description.rows=4;reason.maxLength=300;
 function field(name,input){const l=el("label",name);l.append(input);return l;}
 approve.type=reject.type="button";
 reviewed.type="checkbox";
 const reviewLabel=el("label");reviewLabel.className="moderator-review-check";
 reviewLabel.append(reviewed," I reviewed the position and description for public release.");
 const updateApproval=()=>{approve.disabled=!reviewed.checked||!position.value.trim();};
 reviewed.addEventListener("change",updateApproval);
 for(const input of [position,description])input.addEventListener("input",()=>{reviewed.checked=false;updateApproval();});
 updateApproval();
 async function decide(decision){
  const publish=decision==="published";
  if(publish&&(!reviewed.checked||!position.value.trim()))return;
  const note=reason.value.trim();
  if(!publish&&!note){reason.focus();status("Enter a reason before rejecting this record.");return;}
  if(!publish&&!confirm("Reject this record?"))return;
  await run(async()=>{
   await request("/functions/v1/grrr-moderator",{action:"decide",id:r.id,decision,reason:note||"Reviewed by moderator for public release.",...(publish?{position:position.value,description:description.value}:{})},token);
   await refresh();
  });
 }
 const actions=el("div");actions.className="moderator-actions";actions.append(approve,reject);
 approve.addEventListener("click",()=>decide("published"));reject.addEventListener("click",()=>decide("rejected"));form.addEventListener("submit",e=>e.preventDefault());
 form.append(field("Reviewed position",position),field("Reviewed description",description),field("Internal note (required for rejection)",reason),reviewLabel,actions);card.append(form);q.append(card);
 }}
async function refresh(){if(!token)return;const data=await request("/functions/v1/grrr-moderator",{action:"queue"},token);if(!Array.isArray(data.records))throw Error("Invalid queue response.");render(data.records);status("Loaded "+data.records.length+" pending records (up to 50).");await refreshPhotos();}
$("login").addEventListener("submit",e=>{e.preventDefault();run(async()=>{const password=$("password").value;$("password").value="";const data=await request("/auth/v1/token?grant_type=password",{email:$("email").value.trim(),password});if(typeof data.access_token!=="string")throw Error("Authentication failed.");token=data.access_token;try{await refresh();$("login").hidden=true;$("console").hidden=false;}catch(e){clear();throw e;}});});
$("refresh").addEventListener("click",()=>run(refresh));$("logout").addEventListener("click",()=>{if(busy)return;const old=token;clear();status("Signed out locally.");if(old)request("/auth/v1/logout",{},old).catch(()=>{});});
window.addEventListener("pagehide",()=>{clear();});

async function refreshPhotos(){
 clearPhotos();if(!token)return;
 try{const data=await request("/functions/v1/grrr-photos",{action:"queue"},token);if(!Array.isArray(data.records))throw Error("Invalid photo queue");const box=$("photo-queue");if(!data.records.length)box.append(el("p","No pending photographs."));
 for(const r of data.records){const card=el("article"),info=el("p",r.segment_id+" · "+r.observed_on+" · "+r.kind+" · parent: "+r.parent_status),view=el("button","View photo"),image=el("img"),reason=el("textarea"),approve=el("button","Approve photo"),reject=el("button","Reject photo");card.className="record";image.hidden=true;image.alt="Private evidence preview";image.style.maxWidth="100%";image.style.maxHeight="420px";view.type=approve.type=reject.type="button";reason.placeholder="Internal review reason";reason.maxLength=300;approve.disabled=true;let seen=false;
 view.addEventListener("click",()=>run(async()=>{const res=await fetch(cfg.url+"/functions/v1/grrr-photos",{method:"POST",headers:{apikey:cfg.publishableKey,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({action:"view",id:r.id}),cache:"no-store",signal:AbortSignal.timeout(15000)});if(!res.ok)throw Error(res.status===401?"Authentication expired or invalid.":res.status===403?"Account is not authorized.":"Photo unavailable.");const blob=await res.blob();if(blob.type!=="image/jpeg")throw Error("Invalid photo format");const url=URL.createObjectURL(blob);photoUrls.add(url);image.src=url;image.hidden=false;image.onload=()=>{seen=true;approve.disabled=r.parent_status!=="published";};}));
 const preserve=el("input");preserve.type="checkbox";const preserveLabel=el("label","Preserve significant original ");preserveLabel.append(preserve);preserveLabel.hidden=r.kind!=="original";
 function decide(ok){if(!reason.value.trim()||ok&&!seen){$("photo-status").textContent="View the photo and supply a reason before approval.";return;}if(!confirm(ok?"Approve this photo? Compressed evidence may become public.":"Reject this photo?"))return;run(async()=>{await request("/functions/v1/grrr-photos",{action:"review",id:r.id,approve:ok,preserve:ok&&r.kind==="original"&&preserve.checked,reason:reason.value},token);await refreshPhotos();});}
 approve.addEventListener("click",()=>decide(true));reject.addEventListener("click",()=>decide(false));card.append(info,view,image,reason,preserveLabel,approve,reject);box.append(card);
 }}catch(e){$("photo-status").textContent=e.message;if(/Authentication expired|not authorized/.test(e.message))clear();}
}
$("purge-expired").addEventListener("click",()=>{if(!confirm("Delete expired photo files permanently?"))return;run(async()=>{const result=await request("/functions/v1/grrr-photos",{action:"purge"},token);await refreshPhotos();$("photo-status").textContent="Expired files deleted: "+result.deleted+"; retry needed: "+result.failed;});});
