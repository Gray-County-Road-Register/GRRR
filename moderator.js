import {updateBase,updateDecision,observationDecision,firstPhotoDecision} from "./update-review.mjs?v=2";
import {createModeratorSession} from "./moderator-session.mjs?v=1";
import {reviewId,reviewDestination} from "./review-link.mjs?v=1";
import {activities} from "./backend/validation.mjs?v=20261218edit";
import {buildRoadLabels} from "./road-labels.mjs?v=20261205j";
import {compressPhoto,configurePhotoPicker,photoDisplayName} from "./photo-evidence.mjs?v=20261219resize";

import {createPostPanel} from "./gcw-post.mjs?v=1";
const facebook=createPostPanel();
const $=id=>document.getElementById(id);
const el=(tag,text="")=>{const n=document.createElement(tag);n.textContent=text;return n;};
function button(text,cls,click){
 const b=el("button",text);b.type="button";b.className=cls;b.addEventListener("click",click);return b;
}
const say=(id,text)=>{$(id).textContent=text;};
const reveal=id=>$(id).scrollIntoView({block:"nearest"});
const ref=id=>"Report "+String(id).slice(0,8);
const hasDraft=r=>r.status==="pending"&&(r.has_draft??Boolean(r.edited_at));
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const endpoint="/functions/v1/grrr-moderator",photos="/functions/v1/grrr-photos";
const urls=new Set();
const submittedReviews=new WeakSet();
let token=null,generation=0,busy=false,tab="pending",next=null,current=null;
let activeReview=null,linkChanged=false;
let briefing=null,roads=null,loadingRoads=null,attachment=null,preview=null,attachmentName="";
const fieldIds=["position","description","observed_on","category","activity","condition","severity"];
const messages={
 invalid_fields:"Check the report fields and internal note.",invalid_date:"Choose a valid date, up to today.",
 invalid_category:"Check the observation type and activity.",description_required:"Add a description for this activity.",
 photo_upload_failed:"Upload failed. Existing photos are unchanged. Try again.",
 invalid_photo:"GRRR couldn’t read this photo. Choose another photo.",photo_too_large_after_normalization:"Photo wasn’t saved. Choose a smaller photo. Existing photos are unchanged.",
 unknown_road:"Choose an eligible road section.",photo_upload_closed:"Photo uploads are currently closed.",
 busy:"Another upload is in progress. Refresh in a moment.",capacity:"The upload limit has been reached."
};

let storageWarning=false;
async function authenticate(grant,credentials){
 const res=await fetch(window.GRRR_CONFIG.url+"/auth/v1/token?grant_type="+grant,{
  method:"POST",headers:{apikey:window.GRRR_CONFIG.publishableKey,"Content-Type":"application/json"},
  body:JSON.stringify(credentials),cache:"no-store",signal:AbortSignal.timeout(20000),redirect:"error"
 });
 if(!res.ok){
  const message=grant==="password"&&res.status===400?"Check your email and password.":"Couldn’t verify your session. Try again.";
  throw Object.assign(Error(message),{status:res.status});
 }
 return res.json();
}
const loginSession=createModeratorSession({
 refresh:refresh_token=>authenticate("refresh_token",{refresh_token}),
 onStorageError:()=>{
  storageWarning=true;
  say("session-note","This browser couldn’t remember your sign-in. You can still use this tab.");
 },
 onRevoked:()=>{clear(false);say("status","Your session ended. Sign in again.");}
});

async function request(path,body,access){
 const id=generation;
 if(access===undefined){
  access=await loginSession.access();
  if(id!==generation)throw Error("Signed out.");
  token=access;
 }
 const res=await fetch(window.GRRR_CONFIG.url+path,{
  method:"POST",headers:{apikey:window.GRRR_CONFIG.publishableKey,"Content-Type":"application/json",...(access?{Authorization:"Bearer "+access}:{})},
  body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(body.action==="attach"?55000:20000)
 });
 if(id!==generation)throw Error("Signed out.");
 if(path.startsWith("/auth/v1/logout"))return;
 if(!res.ok){
  const {error}=await res.json().catch(()=>({}));
  if(res.status===401||res.status===403){
   clear();
   throw Error(res.status===401?"Sign in again. Your login is invalid or expired.":"Account is not authorized.");
  }
  if(res.status===409&&current&&["save","attach"].includes(body.action)&&error!=="busy"){
   current.stale=true;editorPreviews(null);
   say("editor-status","This report changed. Refresh before making more changes.");
  }
  if(error==="busy"&&(body.mode==="merge"||body.action==="approve_update"))throw Error("Resolve the pending photo on the published report before merging.");
  if(Object.hasOwn(messages,error))throw Error(messages[error]);
  if(res.status===409)throw Error("This report changed. Refresh to review the latest version before trying again.");
  throw Error("Request failed ("+res.status+"). Refresh to check the latest status.");
 }
 const data=await (["view","public"].includes(body.action)?res.blob():res.json());
 if(id!==generation)throw Error("Signed out.");
 return data;
}
async function run(work,target="status"){
 if(busy)return;
 busy=true;
 const locked=[...document.querySelectorAll("button:enabled,#fields,#photo-edit,#decision,#photo-queue textarea,#photo-queue input")].filter(control=>!control.closest("#county-brief"));
 for(const control of locked)control.disabled=true;
 try{await work();}
 catch(e){
  const where=token?target:"status";
  say(where,["TimeoutError","AbortError","TypeError","SyntaxError"].includes(e.name)?
   "Could not confirm the request. Refresh to check before retrying.":e.message||"Request failed.");
  reveal(where);
 }finally{
  for(const control of locked)control.disabled=false;
  busy=false;
  if(current)updateApproval();
  if(linkChanged)followLink();
 }
}
function resetAttachment(){
 if(preview)URL.revokeObjectURL(preview);
 attachment=preview=null;attachmentName="";
 $("approve-upload").hidden=true;
 $("attachment").value="";
 $("attachment-preview").removeAttribute("src");
 $("attachment-preview").hidden=$("upload-photo").hidden=$("clear-photo").hidden=true;
 say("upload-status","");
}
function releasePreview(container){
 for(const image of container.querySelectorAll("img")){
  if(urls.delete(image.src))URL.revokeObjectURL(image.src);
 }
}
function publicPreview(id){
 const slot=el("div");
 const view=button("View current public photo","secondary",()=>run(async()=>{
  const blob=await request(photos,{action:"public",submission_id:id});
  if(blob.type!=="image/jpeg"||blob.size>512000)throw Error("Public photo unavailable.");
  if(!slot.isConnected)return;
  const image=el("img"),url=URL.createObjectURL(blob);
  image.alt="Current public photograph";image.src=url;urls.add(url);
  slot.replaceChildren(image);
 },current?"upload-status":"photo-status"));
 slot.append(view);return slot;
}
function closeEditor(){
 current=null;resetAttachment();
 editorPreviews(null);
 say("decision-help","");
 releasePreview($("current-photo"));$("current-photo").replaceChildren();
 $("county-brief").hidden=activeReview!==null;
 $("target-search").value="";
 for(const id of ["target-status","existing-details","submitted-details","merge-kind","merge-source","merge-notice","targets","report-id"])$(id).replaceChildren();
 $("report-edit-form").reset();
 $("editor").hidden=true;
 for(const id of ["editor-status","road-label","photo-state","flags","analysis","road-status"])say(id,"");
 $("road-matches").replaceChildren();
 $("reports").hidden=tab==="photos";
}
function clearPhotos(){
 facebook.reset();
 for(const url of urls)URL.revokeObjectURL(url);
 urls.clear();$("photo-queue").replaceChildren();say("photo-status","");
}
function clear(forget=true){
 generation++;token=null;next=null;
 activeReview=null;
 if(forget)loginSession.clear();else loginSession.suspend();
 $("remember").checked=false;$("email").value="";say("session-note","");
 briefing?.reset();briefing=null;$("county-brief").replaceChildren();
 clearPhotos();closeEditor();
 $("password").value="";$("queue").replaceChildren();$("console").hidden=true;$("signin").hidden=false;
}
function fields(){
 const data={segment_id:current.segment};
 for(const id of fieldIds)data[id]=$(id).value.trim();
 return data;
}
function differs(row){
 const data=fields();
 return Object.keys(data).some(k=>data[k]!==row[k]);
}
function changed(){return differs(current.baseline);}
function wouldLoseEdits(){
 return differs(current.row)&&(!current.target||differs(current.target));
}
function unsaved(){
 return current?changed()||$("reason").value.trim()||attachment:
  [...$("photo-queue").querySelectorAll("textarea")].some(t=>t.value.trim());
}
function canLeave(){return !unsaved()||confirm("Discard unsaved changes? This won’t undo completed photo uploads.");}
window.addEventListener("beforeunload",e=>{if(unsaved()){e.preventDefault();e.returnValue="";}});
window.addEventListener("pagehide",()=>{clear(false);say("status","Sign in with your authorized account.");});

// Use the public road geometry only for section labels and selection.
function loadRoads(){
 if(!loadingRoads)loadingRoads=fetch("data/gray-roads.geojson",{signal:AbortSignal.timeout(15000)})
  .then(res=>{if(!res.ok)throw Error();return res.json();})
  .then(data=>{roads=buildRoadLabels(data.features);})
  .catch(()=>{loadingRoads=null;});
 return loadingRoads;
}
function roadName(r){return roads?.get(r.segment_id)?.display||r.road_name||r.segment_id;}
function showRoadPicker(open){
 $("road-picker").hidden=!open;
 $("change-road").setAttribute("aria-expanded",String(open));
 say("change-road",open?"Cancel":"Change road");
 $("road-search").value="";$("road-matches").replaceChildren();$("more-roads").hidden=true;
 if(open){
  $("road-search").focus();searchRoads();
  loadRoads().then(()=>{if(current&&!$("road-picker").hidden)searchRoads();});
 }
}
function searchRoads(limit=8){
 const normalize=s=>(s.toLowerCase().match(/[a-z]+|[0-9]+/g)||[]).filter(w=>!["road","county","rd","and","cr"].includes(w));
 const words=normalize($("road-search").value);
 const list=$("road-matches");list.replaceChildren();$("more-roads").hidden=true;
 if(!roads){say("road-status",loadingRoads?"Loading roads…":"Roads unavailable. Reopen the picker to retry.");return;}
 if(!words.length){say("road-status","Type a road name or intersection.");return;}
 const matches=[...roads].filter(([,road])=>{
  const terms=normalize(road.display);return words.every(w=>terms.includes(w)||w.length>2&&terms.some(t=>t.startsWith(w)));
 });
 matches.sort(([,a],[,b])=>Number(normalize(b.name).includes(words[0]))-Number(normalize(a.name).includes(words[0]))||a.display.localeCompare(b.display,"en",{numeric:true}));
 say("road-status",matches.length?"Choose the matching section.":"No matching road sections.");
 $("more-roads").hidden=matches.length<=limit;
 for(const [id,road] of matches.slice(0,limit)){
  list.append(button(road.display,"secondary",()=>{
   current.segment=id;say("road-label",road.display);showRoadPicker(false);
   $("position-help").hidden=id===current.row.segment_id;invalidate();$("position").focus();
  }));
 }
}
$("change-road").addEventListener("click",()=>showRoadPicker($("road-picker").hidden));
$("road-search").addEventListener("input",()=>searchRoads());
$("more-roads").addEventListener("click",()=>searchRoads($("road-matches").childElementCount+12));

function reviewLabel(row){
 if(row.status==="published"&&row.auto_review==="published"){
  return row.audit_sample===true?"Published automatically · Selected for a spot check":"Published automatically";
 }
 if(row.status!=="pending")return "";
 switch(row.auto_review){
  case "manual":return "Needs manual review.";
  case "linked":return "Compare this update with the published report.";
  case "flags":return "Check the submission flags before publishing.";
  case "date":return "Check the observation date.";
  case "location":return "Check the road and location.";
  case "text":return "Review the wording before publishing.";
  case "duplicate":return "Possible duplicate. Check for an existing report to merge.";
  case "limited":return "Automatic publishing limit reached. Review manually.";
  case "error":return "Automatic review could not finish. Review manually.";
  default:return "";
 }
}
// These hints describe the submitted text. They never populate editable fields
// or set a merge target. Older pending reports may have no intake decision.
function relatedReport(row){
 const id=row.analysis?.related_id;
 return row.status==="pending"&&!row.update_for&&row.analysis?.possible_duplicate===true&&
  typeof id==="string"&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)&&id!==row.id?id:null;
}
function analysisHint(row,editor=false){
 const a=row.analysis;
 if(row.status!=="pending"||!a)return "";
 const hints=[],related=relatedReport(row);
 if(a.possible_duplicate===true&&!row.update_for){
  if(related)hints.push((row.auto_review==="duplicate"?"Compare with ":"Possible duplicate of ")+ref(related)+".");
  else if(row.auto_review!=="duplicate")hints.push("Check for a duplicate.");
 }
 if(["surface","maintenance","drainage","traffic","safety"].includes(a.category)&&a.category!==row.category){
  hints.push("Suggested category · "+cap(a.category)+".");
 }
 if(editor){
  if(a.reason==="mismatch")hints.push("Check the wording against the selected category.");
  else if(a.reason==="detail")hints.push("Check the full description for important details.");
  if(typeof a.description==="string"&&a.description&&a.description!==row.description)
   hints.push("Suggested wording · “"+a.description+"”");
 }
 return hints.join(" ");
}
// Resolve by full IDs, including older requests beyond the first page.
async function pendingForPhotos(records){
 const ids=new Set(records.filter(r=>r.parent_status==="pending").map(r=>r.submission_id));
 const rows=new Map(),seen=new Set();
 let before;
 while(ids.size){
  const page=await request(endpoint,{action:"records",status:"pending",...(before?{before}:{})});
  if(!Array.isArray(page.records))throw Error("Couldn’t load pending reports.");
  for(const row of page.records){
   if(ids.delete(row.id)&&row.status==="pending")rows.set(row.id,row);
  }
  before=page.next;
  if(!before||seen.has(before))break;
  seen.add(before);
 }
 return rows;
}
function summary(row){
 return [roadName(row),row.position,row.observed_on,cap(row.category),row.activity,
   "Condition "+row.condition,"Severity "+row.severity,row.description].filter(Boolean).join(" · ");
}
function approvalPanel(row,photo,editor=false){
 const box=el("section"),feedback=el("p");
 const firstPhoto=row===photo,linked=!firstPhoto&&Boolean(row.update_for);
 const combined=!linked&&!firstPhoto;
 const {source,body,error}=firstPhoto?firstPhotoDecision(photo):
  linked?updateDecision(row,photo):observationDecision(row,photo);
 box.className="update-action";feedback.setAttribute("role","status");
 if(error){feedback.textContent=error;box.append(feedback);return box;}
 box.dataset.updateId=body.id;
 if(firstPhoto){
  box.append(el("strong","Observation already published"),el("p","Only the photo needs approval."));
 }else if(combined){
  box.append(el("strong",editor?"Publish with the details above":hasDraft(row)?"Saved draft to publish":"Observation to publish"));
  if(!editor)box.append(el("p",summary(row)));
 }else{
  const target=row.target,keep=source===target;
  box.append(el("strong","Published observation · "+ref(target.id)),el("p",summary(target)));
  if(!keep)box.append(el("strong",hasDraft(row)?"Saved changes to publish":"Update to publish"),el("p",summary(source)));
  if(keep&&row.description&&row.description!=="Additional photo of the reported condition."){
   box.append(el("p","Private suggestion · "+row.description));
  }
  if(photo&&target.has_approved_photo)box.append(publicPreview(target.id));
  const effect=keep?"Keep the published details.":"Replace the published details with the update shown above.";
  box.append(el("p",effect+(photo?(target.has_approved_photo?" Replace the public photo.":" Publish this photo on that report."):"")));
 }
 const caption=combined?"Approve observation & photo":firstPhoto?"Approve photo":"Approve update";
 const css=combined?"approve-observation":firstPhoto?"approve-photo":"approve-update";
 const approve=button(caption,css,async()=>{
  if(busy||!token||!box.isConnected||approve.hidden||submittedReviews.has(row))return;
  if(editor){
   if(!current||current.row!==row||current.stale||attachment||row.version!==body.version)return;
   if(combined){
    if(current.target||!$("report-edit-form").reportValidity())return;
    const edits=fields();
    if(!edits.position||(edits.activity==="other"&&!edits.description)){
     feedback.textContent="Enter a position and a description for this activity.";return;
    }
    body.fields=edits;
   }else if(changed()||$("reason").value.trim())return;
  }else if(!canLeave())return;
  // Disable the action for this snapshot even if its response is lost.
  submittedReviews.add(row);
  if(current?.row===row)current.stale=true;
  for(const panel of document.querySelectorAll(".update-action")){
   if(panel.dataset.updateId!==body.id)continue;
   const action=panel.querySelector(".approve-update,.approve-observation,.approve-photo");
   if(action)action.hidden=true;
   panel.querySelector("[role=status]").textContent="Refresh to check this decision before trying again.";
  }
  feedback.textContent="Saving approval…";
  const queueTab=tab;
  await run(async()=>{
   const result=await request(endpoint,body);
   if(result.status!=="approved")throw Error("Approval unconfirmed. Refresh before retrying.");
   briefing?.invalidate?.();
   const message=combined?"Observation and photo published together.":firstPhoto?"Photo approved and published.":
    photo?"Update approved. Photo published on the original report.":"Update approved on the original report.";
   closeEditor();clearPhotos();$("queue").replaceChildren();$("load-more").hidden=true;
   say("status",message);reveal("status");
   try{await load(queueTab,false,message);}
   catch(e){if(token)say("status",message+" Refresh to reload the queue.");else throw e;}
  });
  if(box.isConnected)feedback.textContent="Refresh to check the current status before trying again.";
 });
 if(photo){
  approve.hidden=true;
  const img=el("img");
  img.hidden=true;img.alt="Photo submitted for review";
  box.append(img);
  feedback.textContent="Loading the photo for review…";
  request(photos,{action:"view",id:photo.id}).then(async blob=>{
   if(!box.isConnected)return;
   if(blob.type!=="image/jpeg"||blob.size<1||blob.size>512000)throw Error();
   const url=URL.createObjectURL(blob);urls.add(url);img.src=url;
   try{await img.decode();}
   catch(e){URL.revokeObjectURL(url);urls.delete(url);throw e;}
   if(!box.isConnected)return;
   if(submittedReviews.has(row))return;
   img.hidden=false;feedback.textContent="Check the location and look for faces, plates and identifying details.";
   approve.hidden=false;
  }).catch(()=>{if(box.isConnected)feedback.textContent="Couldn’t show the photo. Refresh to try again.";});
 }
 box.append(feedback,approve);
 return box;
}

function recordCard(r){
 const card=el("article"),info=el("div"),meta=el("p"),description=el("p",r.description);
 card.className="record";meta.className="metadata";description.className="excerpt";
 meta.textContent=[r.observed_on,cap(r.category),r.update_for?cap(r.update_kind||"Update")+" request":"",ref(r.id),r.has_approved_photo?"Public photo":"",r.has_pending_photo?"Photo awaiting review":"",hasDraft(r)?"Private draft":""].filter(Boolean).join(" · ");
 const heading=el("h3",roadName(r));heading.dataset.road=r.segment_id;
 info.append(heading,meta);
 const review=reviewLabel(r);
 if(review){
  const note=el("p",review);
  note.className=r.status==="pending"||r.audit_sample===true?"review-note check":"review-note";
  info.append(note);
 }
 const hint=analysisHint(r);
 if(hint){
  const note=el("p",hint);note.className="review-note";info.append(note);
 }
 info.append(description);
 const edit=button(r.status==="published"?"Edit report":"Review report","edit-record",()=>{openEditor(r);if(current)current.card=card;});
 card.append(info,edit);
 if(r.status==="pending"&&(r.update_for||r.has_pending_photo)){
  card.append(approvalPanel(r,r.previewPhoto));
  if(activeReview===r.id){edit.classList.add("secondary");card.append(edit);}
 }
 if(r.status==="published"){
  const post=button("Facebook post","secondary gcw-button",()=>{
   if(!busy&&token&&tab==="published"&&card.isConnected)facebook.open(card,post,window.GRRR_CONFIG,r.id,roads);
  });
  post.setAttribute("aria-expanded","false");card.append(post);
 }
 return card;
}
function replaceLink(id){
 history.replaceState(history.state,"",location.pathname+location.search+(id?"#review="+id:""));
}
function showTab(name,review=null){
 if(review===null&&activeReview!==null&&reviewId(location.hash)===activeReview)replaceLink(null);
 activeReview=review;
 $("console").classList.toggle("direct-review",review!==null);
 tab=name;
 clearPhotos();closeEditor();
 for(const item of ["pending","published","photos"])$(item+"-tab").setAttribute("aria-pressed",String(item===name));
 $("photos").hidden=name!=="photos";
 $("purge-expired").hidden=review!==null;
 $("load-more").hidden=true;
 $("queue").replaceChildren();next=null;
}
async function loadReview(id){
 // Remove the previous card before waiting, so a failed link never leaves
 // an unrelated approval button on screen. No queue scan or automatic write.
 showTab("pending",id);
 say("list-heading","Observation from alert");
 say("status","Opening observation…");
 if(!id){
  // Verify access before exposing any console controls for a malformed link.
  await request(endpoint,{action:"records",status:"pending"});
  say("status","This link is incomplete. Open Pending to see the queue.");
  return;
 }
 const data=await request(endpoint,{action:"review_item",id});
 if(reviewId(location.hash)!==id){linkChanged=true;return;}
 const destination=reviewDestination(id,data);
 const {record,photo}=data;
 say("status","");
 if(destination==="closed"){
  say("status","This observation is no longer available for review. Open Pending to see the queue.");
  return;
 }
 if(destination==="photos"){
  showTab("photos",id);
  renderPhotos([photo],new Map());
  return;
 }
 if(destination==="published"){
  showTab("published",id);
  say("list-heading","Already published");
  say("status","This observation has no pending photo. No approval is needed.");
 }
 record.previewPhoto=photo;
 const card=recordCard(record);
 $("queue").append(card);
 if(destination==="editor"){
  openEditor(record,true);
  current.card=card;
 }
}
function focusReview(){
 const target=current?"editor-heading":tab==="photos"?"photo-queue":"list-heading";
 if(target==="photo-queue")$(target).tabIndex=-1;
 $(target).focus({preventScroll:true});
 $(current?"editor":target).scrollIntoView({block:"start"});
 if($("status").textContent)reveal("status");
}
function followLink(){
 if(busy){linkChanged=true;return;}
 linkChanged=false;
 const id=reviewId(location.hash);
 if(!token){
  if(id!==null)say("status",id?"Sign in to review this observation.":"This link is incomplete. Sign in to open the queue.");
  return;
 }
 if(id===activeReview)return;
 if(!canLeave()){replaceLink(activeReview);return;}
 if(id===null){navigate("pending",true);return;}
 run(async()=>{await loadReview(id);focusReview();});
}
window.addEventListener("hashchange",followLink);
async function load(name=tab,more=false,message=""){
 if(name==="photos"){
  const data=await request(photos,{action:"queue"});
  if(!Array.isArray(data.records))throw Error("Could not load photographs.");
  const pending=await pendingForPhotos(data.records);
  showTab(name);renderPhotos(data.records,pending);say("status",message);return;
 }
 const data=await request(endpoint,{action:"records",status:name,...(more?{before:next}:{})});
 if(!Array.isArray(data.records))throw Error("Could not load observations.");
 if(name==="pending"&&data.records.some(r=>r.has_pending_photo)){
  try{
   const queue=await request(photos,{action:"queue"});
   for(const row of data.records)row.previewPhoto=queue.records.find(p=>p.submission_id===row.id&&p.kind==="compressed");
  }catch(e){
   if(!token)throw e;
   // Keep text review available if the private photo service is unavailable.
  }
 }
 if(!more)showTab(name);
 say("list-heading",cap(name)+" observations");
 const q=$("queue");
 for(const r of data.records)q.append(recordCard(r));
 if(!q.children.length){
  q.append(el("p","No "+name+" observations."));
  if(name==="pending"){
   q.append(el("p","Check Photos for images on reports that are already public."),
    button("Check photo queue","check-photos",()=>navigate("photos")));
  }
 }
 next=data.next;$("load-more").hidden=!next;
 say("status",message);
}
function navigate(name,confirmed=false){
 if(busy||(!confirmed&&!canLeave()))return;
 run(async()=>{await load(name);reveal("status");});
}
for(const name of ["pending","published","photos"])$(name+"-tab").addEventListener("click",()=>navigate(name));
$("refresh").addEventListener("click",()=>{
 if(activeReview===null)return navigate(tab);
 if(!busy&&canLeave())run(async()=>{await loadReview(activeReview);focusReview();});
});
$("load-more").addEventListener("click",()=>run(()=>load(tab,true)));
async function enterConsole(restore){
 const id=generation,remember=$("remember").checked;
 storageWarning=false;
 say("session-note","");
 say("status",restore?"Restoring your sign-in…":"Signing in…");
 try{
  if(restore){
   const access=await loginSession.restore();
   if(id!==generation)return;
   if(!access){say("status","Sign in with your authorized account.");return;}
   token=access;
  }else{
   const password=$("password").value;$("password").value="";
   const data=await authenticate("password",{email:$("email").value.trim(),password});
   if(id!==generation)return;
   token=await loginSession.start(data,remember);
  }
  // Refreshing an Auth session alone never grants access to moderator data.
  // Resolve the exact alert after sign-in, including a remembered session.
  const review=reviewId(location.hash);
  if(review===null)await Promise.all([load("pending"),loadRoads()]);
  else{
   loadRoads();
   await loadReview(review);
  }
  if(!token||id!==generation)return;
  if(roads){
   for(const title of $("queue").querySelectorAll("h3[data-road]")){
    const road=roads.get(title.dataset.road);
    if(road)title.textContent=road.display;
   }
  }
  $("signin").hidden=true;$("console").hidden=false;
  $("email").value="";$("remember").checked=false;
  if(!storageWarning&&loginSession.hasSaved())say("session-note","Remembered on this device. Sign out to forget this login.");
  if(activeReview!==null)focusReview();
  import("./county-brief.mjs?v=1").then(({mountCountyBrief})=>{
   if(token&&id===generation)briefing=mountCountyBrief($("county-brief"),window.GRRR_CONFIG);
  }).catch(()=>{if(token&&id===generation)say("county-brief","County brief unavailable. Refresh to retry.");});
 }catch(e){
  if(id===generation)clear(!restore);
  if(restore&&loginSession.hasSaved())throw Error("Couldn’t restore your sign-in. Reload to try again or sign in below.");
  throw e;
 }
}
$("login").addEventListener("submit",e=>{
 e.preventDefault();run(()=>enterConsole(false));
});
$("logout").addEventListener("click",()=>{
 if(busy||!canLeave())return;
 const old=token;clear();say("status","Signed out on this device.");
 if(old)request("/auth/v1/logout?scope=local",{},old).catch(()=>{});
});
function resumeSession(){
 if(!token&&!busy&&loginSession.hasSaved())run(()=>enterConsole(true));
}
window.addEventListener("pageshow",e=>{if(e.persisted)resumeSession();});

function options(id,values,selected){
 const select=$(id);
 select.replaceChildren(...values.map(v=>new Option(cap(v),v)));
 select.value=selected;
}
function editorPreviews(row){
 for(const id of ["observation-preview","update-preview"]){
  const slot=$(id);
  releasePreview(slot);slot.replaceChildren();slot.hidden=true;
 }
 if(!row||row.status!=="pending"||(!row.update_for&&!row.has_pending_photo))return;
 const slot=$(row.update_for?"update-preview":"observation-preview");
 slot.append(approvalPanel(row,row.previewPhoto,true));
}
function updateApproval(){
 const ready=!current.stale&&$("reviewed").checked&&!attachment&&Boolean($("position").value.trim());
 const edited=changed()||Boolean(attachment)||Boolean($("reason").value.trim());
 $("update-preview").hidden=!current.row.update_for||edited;
 const combined=current.row.status==="pending"&&!current.row.update_for&&current.row.has_pending_photo&&!current.target;
 $("observation-preview").hidden=!combined||Boolean(attachment);
 say("publish",combined?"Publish text only":"Publish reviewed record");
 const needed=[];
 if(current.stale)needed.push("Refresh to load the latest version.");
 else if(attachment)needed.push("Finish the upload or clear the selected photo.");
 else{
  if(current.target&&!$("reason").value.trim())needed.push("Enter a private reason for a manual merge.");
  if(combined)needed.push("Use the button above to approve both. The checkbox is only for publishing without the photo.");
  else if(!$("reviewed").checked)needed.push("Check the review box for manual changes.");
  if(!$("position").value.trim())needed.push("Enter a position.");
 }
 say("decision-help",needed.join(" "));
 $("publish").disabled=!ready;
 $("correct").disabled=!ready||!changed()||!$("reason").value.trim();
 $("merge").disabled=!ready||!current.target||!$("reason").value.trim();
 $("save-draft").disabled=current.stale||Boolean(attachment);
 $("reject").disabled=$("upload-photo").disabled=current.stale;
 $("approve-upload").disabled=current.stale||current.row.status!=="published"||!attachment;
}
function invalidate(){
 $("reviewed").checked=false;if(!current.stale)say("editor-status","");updateApproval();
}
function activitiesForCategory(value="other"){
 options("activity",activities[$("category").value],value);
 $("description").required=$("activity").value==="other";
}
$("category").addEventListener("change",()=>{activitiesForCategory();invalidate();});
$("activity").addEventListener("change",()=>{$("description").required=$("activity").value==="other";invalidate();});
$("fields").addEventListener("input",e=>{if(e.target.id!=="road-search")invalidate();});
$("reviewed").addEventListener("change",updateApproval);
$("reason").addEventListener("input",updateApproval);
$("report-edit-form").addEventListener("submit",e=>e.preventDefault());
function showCurrentPhoto(){
 const slot=$("current-photo"),published=current.target||current.row;
 releasePreview(slot);slot.replaceChildren();
 if(published.has_approved_photo)slot.append(publicPreview(published.id));
}
function photoState(){
 const r=current.row;
 const published=r.status==="published";
 say("photo-label",published?(r.has_approved_photo?"Replace photo":"Add photo"):(r.has_pending_photo?"Replace pending photo":"Add photo"));
 say("photo-help",published?
  "Check the preview for faces, plates and identifying details. Approving publishes only this photo on the saved report. Text changes are separate.":
  "After uploading, review the saved photo and the report together.");
 $("upload-photo").classList.toggle("secondary",published);
 say("photo-state",[
  r.has_approved_photo?"The public photo stays visible until a replacement is approved.":"",
  r.has_pending_photo?(published?"One photo is waiting in Photos. Approving a new photo here keeps that one in review.":"Another upload for review will replace the waiting photo."):"",
  !r.has_approved_photo&&!r.has_pending_photo?"No photo attached.":""
 ].filter(Boolean).join(" "));
}
function details(container,row){
 const box=$(container);box.replaceChildren();
 if(!row){box.append(el("p","Original report unavailable. Refresh before merging."));return;}
 box.append(el("strong",roadName(row)),el("p",row.position),el("p",row.observed_on+" · "+cap(row.category)+" · "+row.activity),
  el("p","Condition "+row.condition+" · Severity "+row.severity),el("p",row.description),
  el("p",ref(row.id)+(row.has_approved_photo?" · Public photo":"")+(row.has_pending_photo?" · Photo awaiting review":"")));
}
function showTargets(){
 const q=$("target-search").value.trim().toLowerCase().split(/\s+/);
 const list=$("targets");list.replaceChildren();
 const related=relatedReport(current.row);
 const match=related&&current.candidates.find(row=>row.id===related);
 const candidates=match?[match,...current.candidates.filter(row=>row!==match)]:current.candidates;
 for(const row of candidates){
  const label=[row===match?"Possible match":"",ref(row.id),roadName(row),row.observed_on,cap(row.category),row.position,row.description].filter(Boolean).join(" · ");
  if(!q.every(term=>label.toLowerCase().includes(term)))continue;
  list.append(button(label.length>220?label.slice(0,217)+"…":label,"secondary",()=>{
   if(wouldLoseEdits()&&!confirm("Use the published report as the starting point? Unsaved field changes will be discarded."))return;
   current.target=row;
   $("target-picker").hidden=true;
   $("choose-target").setAttribute("aria-expanded","false");
   mergePanel();fillFields(row);
   $("merge-info").scrollIntoView({block:"start"});
  }));
 }
 $("more-targets").hidden=!current.after;
 const missing=related&&!match?(current.after?"Load more reports to find "+ref(related)+". ":ref(related)+" is unavailable. "):"";
 say("target-status",missing+list.children.length+" matches in "+current.candidates.length+" loaded reports. Select a report to compare before merging.");
}
function loadTargets(more=false){
 const edit=current;
 run(async()=>{
  const data=await request(endpoint,{action:"records",status:"published",...(more?{before:edit.after}:{})});
  if(!Array.isArray(data.records))throw Error("Could not load published reports.");
  if(edit!==current)return;
  edit.candidates.push(...data.records);edit.after=data.next;showTargets();
 },"target-status");
}
$("choose-target").addEventListener("click",()=>{
 if(!current||busy)return;
 const open=$("target-picker").hidden;
 $("target-picker").hidden=!open;
 $("choose-target").setAttribute("aria-expanded",String(open));
 say("choose-target",open?"Close report search":pickerLabel(current.row));
 if(open){
  $("target-search").focus();
  if(current.candidates.length)showTargets();
  else{say("target-status","Loading published reports…");loadTargets();}
 }
});
$("more-targets").addEventListener("click",()=>loadTargets(true));
$("target-search").addEventListener("input",showTargets);
function pickerLabel(row){
 const id=relatedReport(row);
 return id?"Find "+ref(id)+" to compare":"Merge with another report";
}
function mergePanel(){
 const {row,target}=current;
 const pending=row.status==="pending",linked=!!row.update_for,merging=linked||!!target;
 showCurrentPhoto();
 $("merge-panel").hidden=!pending;
 $("choose-target").hidden=merging;
 $("merge-info").hidden=!merging;
 $("merge-notice").hidden=!merging;
 $("cancel-merge").hidden=linked;
 $("merge").hidden=!target;
 $("publish").hidden=!pending||merging;
 $("save-draft").hidden=!pending||!!target&&!linked;
 $("reject").hidden=!pending||!!target&&!linked;
 $("correct").hidden=pending;
 say("note-label",merging?(linked?"Private reason for manual merge or rejection (required)":"Reason for merge (required, private)"):pending?"Internal note (required to reject)":"Reason for correction (required, private)");
 if(!merging)return;
 details("existing-details",target);details("submitted-details",row);
 $("use-target").hidden=!target;
 say("merge-kind",cap(row.update_kind||"duplicate")+" request · Review both reports before merging.");
 say("merge-notice",target?"This will update "+roadName(target)+" ("+ref(target.id)+") with the details above. "+
   (row.has_pending_photo?"The new photo will move to that report’s private review queue. ":"")+
   (linked?"Saving a draft only changes the pending request.":""):"An original published record is needed to merge this update.");
}
function fillFields(row){
 current.segment=row.segment_id;say("road-label",roadName(row));showRoadPicker(false);$("position-help").hidden=true;
 for(const id of ["observed_on","position","description"])$(id).value=row[id];
 options("category",Object.keys(activities),row.category);
 options("condition",["good","fair","poor","unknown"],row.condition);
 options("severity",["minor","moderate","severe","unknown"],row.severity);
 activitiesForCategory(row.activity);
 say("merge-source",row===current.row?(hasDraft(row)?"Editing the saved draft.":"Editing the submitted details."):"Editing the published details. Copy any changes you want to keep from the proposal.");
 invalidate();
}
function selectSource(original){
 if(!current||busy||wouldLoseEdits()&&!confirm("Replace the details in the editor?"))return;
 fillFields(original?current.target:current.row);
 reveal("merge-source");
}
$("use-target").addEventListener("click",()=>selectSource(true));
$("use-submitted").addEventListener("click",()=>selectSource(false));
$("cancel-merge").addEventListener("click",()=>{
 if(!current||busy||current.row.update_for||wouldLoseEdits()&&!confirm("Restore the pending report details?"))return;
 current.target=null;mergePanel();fillFields(current.row);say("choose-target",pickerLabel(current.row));
});
function openEditor(row,fromAlert=false){
 if((busy&&!fromAlert)||!token)return;
 if(submittedReviews.has(row)){
  say("status","Refresh to check the latest report before reviewing it again.");reveal("status");return;
 }
 if(tab==="photos")$("photos").hidden=true;
 facebook.reset();
 const pending=row.status==="pending";
 const target=pending&&row.update_for&&row.target?.id===row.update_for?row.target:null;
 const base=target?updateBase(row):row;
 current={row,target,candidates:[],segment:base.segment_id,baseline:base,stale:false};
 $("reports").hidden=true;$("editor").hidden=false;$("county-brief").hidden=true;
 say("status","");say("editor-heading",pending?"Review pending observation":"Edit published observation");
 say("report-id",ref(row.id));
 say("flags",[reviewLabel(row),row.flags?.length?"Check before publication · "+row.flags.join(", "):""].filter(Boolean).join(" "));
 say("analysis",analysisHint(row,true));
 $("target-picker").hidden=true;$("choose-target").setAttribute("aria-expanded","false");
 say("choose-target",pickerLabel(row));
 $("observed_on").max=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 editorPreviews(row);
 mergePanel();fillFields(base);photoState();
 $("editor-heading").focus();
}
$("back").addEventListener("click",()=>{
 if(busy||!canLeave())return;
 if(activeReview!==null)return navigate(tab,true);
 const reloadPhotos=tab==="photos"&&(current?.photoChanged||current?.stale);
 closeEditor();
 if(tab==="photos"){
  $("photos").hidden=false;$("photos-tab").focus();
  if(reloadPhotos){
   clearPhotos();
   run(()=>load("photos"));
  }
 }
 else $("list-heading").focus();
});
async function save(mode){
 if(!current||busy||current.stale)return;
 const row=current.row,reason=$("reason").value.trim();
 const reviewed=["publish","correct","merge"].includes(mode);
 if(mode==="publish"&&(row.update_for||current.target))return;
 if(mode==="merge"&&!current.target)return;
 if(mode==="draft"&&row.update_for&&current.target&&!differs(current.target)&&differs(row)&&
    !confirm("Save the published details over this proposal as a private draft?"))return;
 if(reviewed&&!$("reviewed").checked)return;
 if(["reject","correct","merge"].includes(mode)&&!reason){
  say("editor-status","Enter an internal reason.");$("reason").focus();return;
 }
 if(mode==="reject"){
  if(!confirm("Reject this observation and discard any unsaved changes?"))return;
 }else{
  if(attachment||!$("report-edit-form").reportValidity())return;
  if(!$("position").value.trim()||($("description").required&&!$("description").value.trim())){
   say("editor-status","Enter the position and a description for this activity.");return;
  }
 }
 const record={action:"save",id:row.id,version:row.version,status:row.status,mode,reason,reviewed};
 if(mode!=="reject")record.fields=fields();
 if(mode==="merge"){
  record.target_id=current.target.id;record.target_version=current.target.version;
  if(!confirm("Update "+roadName(current.target)+" ("+ref(current.target.id)+") and mark this submission as merged?"))return;
 }
 await run(async()=>{
  say("editor-status","Saving observation…");
  const result=await request(endpoint,record);
  const expected={merge:"merged",draft:"pending",publish:"published",correct:"published",reject:"rejected"};
  if(result.status!==expected[mode])throw Error("Save not confirmed. Refresh before retrying.");
  if(reviewed)briefing?.invalidate?.();
  const message={merge:"Merged into the existing published report.",draft:"Private draft saved.",publish:"Observation published.",correct:"Public changes saved.",reject:"Observation rejected."}[mode]+
    (row.has_pending_photo&&reviewed?" Review the pending image in Photos.":"");
  closeEditor();$("queue").replaceChildren();$("load-more").hidden=true;
  say("status",message);reveal("status");
  try{await load(tab,false,message);}
  catch(e){if(token)say("status",message+" Refresh to reload the list.");else throw e;}
 },"editor-status");
}
for(const [id,mode] of [["merge","merge"],["save-draft","draft"],["publish","publish"],["correct","correct"],["reject","reject"]]){
 $(id).addEventListener("click",()=>save(mode));
}
configurePhotoPicker($("attachment"));
$("attachment").addEventListener("change",()=>{
 const file=$("attachment").files?.[0];
 if(!file||busy||!current)return;
 const editing=current,name=photoDisplayName(file);
 run(async()=>{
  resetAttachment();say("upload-status",name?"Preparing “"+name+"”…":"Preparing photo…");
  const compressed=await compressPhoto(file);
  if(current!==editing)return;
  const image=$("attachment-preview");
  preview=URL.createObjectURL(compressed);
  image.src=preview;
  try{await image.decode();}
  catch{
   if(current!==editing)return;
   resetAttachment();throw Error("Could not show the photo. Choose another image.");
  }
  if(current!==editing)return;
  attachment=compressed;attachmentName=name;
  image.hidden=$("upload-photo").hidden=$("clear-photo").hidden=false;
  $("approve-upload").hidden=editing.row.status!=="published";
  say("upload-status",(name?"Selected “"+name+"”. ":"Photo selected. ")+
   (editing.row.status==="published"?"Check the photo before approving it for public display.":"Upload for review or clear this selection."));
  $("reviewed").checked=false;
 },"upload-status");
});
$("clear-photo").addEventListener("click",()=>{resetAttachment();updateApproval();});
$("upload-photo").addEventListener("click",()=>uploadAttachment(false));
$("approve-upload").addEventListener("click",()=>uploadAttachment(true));
function uploadAttachment(approveNow){
 if(!attachment||busy||!current||current.stale)return;
 const row=current.row,blob=attachment,label=attachmentName?"“"+attachmentName+"”":"the photo";
 if(approveNow&&(row.status!=="published"||$("attachment-preview").hidden||$("approve-upload").hidden))return;
 if(!approveNow&&row.has_pending_photo&&!confirm("Replace the photo awaiting review? The previous pending image will leave the queue."))return;
 return run(async()=>{
  say("upload-status","Uploading "+label+"…");
  const bytes=new Uint8Array(await blob.arrayBuffer());
  if(current?.row!==row||blob!==attachment)return;
  let raw="";
  for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
  const body={action:"attach",id:row.id,version:row.version,status:row.status,photo:btoa(raw)};
  if(approveNow)body.approve_now=true;
  const result=await request(endpoint,body);
  if(current?.row!==row)return;
  if(result.status!==(approveNow?"approved":"pending_review")||!result.version||result.version===row.version||
   (approveNow&&typeof result.has_pending_photo!=="boolean"))
   throw Error("Upload not confirmed for "+label+". Refresh before retrying.");
  row.version=result.version;
  row.has_pending_photo=approveNow?result.has_pending_photo:true;
  if(approveNow){row.has_approved_photo=true;briefing?.invalidate?.();}
  if(row.status==="pending"){
   row.previewPhoto=null;
   try{
    const queue=await request(photos,{action:"queue"});
    if(current?.row!==row)return;
    row.previewPhoto=queue.records.find(p=>p.submission_id===row.id&&p.kind==="compressed");
   }catch(e){if(!token)throw e;}
   editorPreviews(row);
  }
  if(tab==="photos"){
   // The list's action belongs to the old image. Rebuild it on return.
   current.photoChanged=true;
   releasePreview($("photo-queue"));$("photo-queue").replaceChildren();
  }else if(current.card){
   releasePreview(current.card);
   const updated=recordCard(row);current.card.replaceWith(updated);current.card=updated;
  }
  resetAttachment();photoState();mergePanel();
  let message=approveNow?"Uploaded and published "+label+".":"Uploaded "+label+" for review.";
  if(!approveNow)message+=" "+(row.status==="published"?"Check the Photos tab.":row.previewPhoto?"Review the new preview to approve both together.":"Refresh Photos to review the saved image.");
  if(changed())message+=" Your text edits are still unsaved.";
  say("upload-status",message);reveal("upload-status");
 },"upload-status");
}

function renderPhotos(records,pending){
 const list=$("photo-queue");
 if(!records.length)list.append(el("p","No pending photographs."));
 for(const r of records){
  const card=el("article"),img=el("img"),reason=el("textarea"),label=el("label","Internal review reason");
  const parent=pending.get(r.submission_id);
  const together=Boolean(parent)&&r.kind==="compressed"&&r.parent_status==="pending";
  const first=r.kind==="compressed"&&r.parent_status==="published"&&r.has_approved_photo===false;
  let seen=false,url=null;
  img.hidden=true;img.alt="Private evidence preview";
  reason.rows=2;reason.maxLength=300;label.append(reason);
  const preserve=el("input"),preserveLabel=el("label");
  preserve.type="checkbox";preserveLabel.className="review-check";preserveLabel.hidden=r.kind!=="original";
  preserveLabel.append(preserve,"Preserve significant original");
  const view=button("View photo","view-photo secondary",()=>run(async()=>{
   const blob=await request(photos,{action:"view",id:r.id});
   if(blob.type!=="image/jpeg")throw Error("Invalid photo format.");
   if(url){URL.revokeObjectURL(url);urls.delete(url);}
   url=URL.createObjectURL(blob);urls.add(url);img.src=url;
   await img.decode();
   if(!card.isConnected)return;
   img.hidden=false;seen=true;
   approve.disabled=r.parent_status!=="published";view.hidden=true;
  },"photo-status"));
  function decide(ok){
   if(!reason.value.trim()){
    say("photo-status","Supply a reason for this photo decision.");reason.focus();return;
   }
   if(ok&&(!seen||r.parent_status!=="published"))return;
   if(!confirm(ok?(r.kind==="compressed"?"Approve this image for public display in place of any current photo?":"Approve this private original?"):"Reject this photo?"))return;
   run(async()=>{
    const result=await request(photos,{action:"review",id:r.id,approve:ok,preserve:ok&&r.kind==="original"&&preserve.checked,reason:reason.value.trim()});
    if(result.status!==(ok?"approved":"rejected"))throw Error("Review not confirmed. Refresh before retrying.");
    if(ok&&r.kind==="compressed")briefing?.invalidate?.();
    if(url){URL.revokeObjectURL(url);urls.delete(url);}
    releasePreview(card);card.remove();
    if(!list.children.length)list.append(el("p",records.length===50?"Refresh to load more pending photographs.":"No pending photographs."));
    say("photo-status",ok?"Photo approved.":"Photo rejected.");reveal("photo-status");
   },"photo-status");
  }
  const actions=el("div"),approve=button("Approve photo","approve-photo",()=>decide(true));
  approve.disabled=true;
  actions.className="actions";actions.append(approve,button("Reject photo","reject-photo danger",()=>decide(false)));
  card.append(el("h3",roadName(r)),el("p",r.observed_on+" · "+r.kind+" · "+r.parent_status+" observation · "+ref(r.submission_id)));
  if(r.description)card.append(el("p",r.description));
  if(r.has_approved_photo&&r.parent_status==="published"&&r.kind==="compressed"){
   card.append(el("p","Approving the replacement will keep the previous image in private history."),el("strong","Current public photo"),publicPreview(r.submission_id),el("strong","Pending replacement"));
  }
  if(first){
   card.append(approvalPanel(r,r));
  }else if(together){
   parent.previewPhoto=r;
   card.append(approvalPanel(parent,r));
   const review=button("Review report","secondary edit-record",()=>{
    if(busy||!canLeave())return;
    openEditor(parent);
   });
   card.append(review);
  }else{
   card.append(view,img);
   if(r.parent_status!=="published"){
    card.append(el("p",parent?"Originals stay private. Publish the report before reviewing an original.":"Refresh to check the pending report."));
    if(parent)card.append(button("Review report","edit-record",()=>{
     if(busy||!canLeave())return;
     openEditor(parent);
    }));
   }
  }
  if(r.parent_status!=="published"||first)approve.remove();
  label.firstChild.textContent=together||first?"Private reason for rejecting the photo":"Internal review reason (required)";
  if(together||first){
   const reject=el("details");reject.append(el("summary","Reject photo instead"),label,actions);card.append(reject);
  }else card.append(label,preserveLabel,actions);
  list.append(card);
 }
}
$("purge-expired").addEventListener("click",()=>{
 if(!canLeave()||!confirm("Delete expired photo files permanently?"))return;
 run(async()=>{
  const result=await request(photos,{action:"purge"});
  await load("photos",false,result.deleted+" expired files deleted. "+result.failed+" need a retry.");
 },"photo-status");
});

followLink();
resumeSession();
