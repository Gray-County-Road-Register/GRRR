import {pickRoadAtPoint,roadPickRadius} from "./road-pick.mjs?v=20261205ag";
import {distanceToRoad,sortRoadsByDistance,formatRoadDistance} from "./road-distance.mjs";
import {buildRoadLabels} from "./road-labels.mjs?v=20261205j";
import {observationLocations,groupObservationPins} from "./photo-map.mjs?v=20261218pins&review=1";
import {visibleRecords} from "./record-list.mjs";
import {loadTurnstile} from "./turnstile-loader.mjs?v=20261205c";
import {photoContext,photoRoads} from "./photo-context.mjs";
import {compressPhoto,configurePhotoPicker,photoDisplayName,PHOTO_SOURCE_LIMIT} from "./photo-evidence.mjs?v=20261219resize";
import {duplicateReportEmail} from "./duplicate-report.mjs?v=20261205w";
import {countyEmail} from "./county-contact.mjs?v=20261205n";
import {buildPayload,sendObservation} from "./contribution.mjs?v=20261219receipts";
"use strict";
const $=id=>document.getElementById(id);
const state={roads:[],records:[],selected:null,mapPick:null,map:null,layer:null,recordError:false,recordsLoaded:false,imagery:null,labels:null,location:null,locationLayer:null,observationLayer:null,observationPoints:[],locationRequest:0,manualPin:false,photoLocationRevision:null,roadReady:false,roadLabels:new Map(),roadSort:"name",roadSortGPS:null,roadSortRequest:0,roadSortDistances:new Map(),reportRoad:null,reportPoint:null,reportCandidate:null,pickingReport:false,suggestion:null};
const label=r=>r.properties.LABEL||r.properties.RD||"Unnamed road";
const seg=r=>typeof r.properties.NGSEGID==="string"&&r.properties.NGSEGID.trim()?"ng911:"+r.properties.NGSEGID.trim():"";
const ref=r=>seg(r)||"Provisional feature "+r.properties.OBJECTID;
const detail=r=>state.roadLabels.get(seg(r))?.detail||"";
const displayRoad=r=>state.roadLabels.get(seg(r))?.display||label(r);
const val=id=>$(id).value.trim();
function node(tag,value){const n=document.createElement(tag);n.textContent=value;return n;}
let listLimit=30;
const roadName=r=>{const road=state.roads.find(x=>seg(x)===r.segment_id);return road?displayRoad(road):"Road name unavailable";};
function updateRegistryStats(){
 const fmt=n=>n.toLocaleString("en-US"),ready=state.recordsLoaded&&!state.recordError,empty=state.recordError?"Unavailable":"—";
 $("stat-roads").textContent=state.roadReady?fmt(state.roads.length):state.roadError?"Unavailable":"—";
 $("stat-observations").textContent=ready?fmt(state.records.length):empty;
 $("stat-photos").textContent=ready?fmt(state.records.filter(r=>r.has_approved_photo===true).length):empty;
 $("stat-observed-roads").textContent=ready?fmt(new Set(state.records.map(r=>r.segment_id).filter(Boolean)).size):empty;
 const newest=ready?state.records.reduce((latest,r)=>{const date=String(r.published_on||"").slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(date)&&date>latest?date:latest;},""):"";
 $("stat-latest").textContent=ready?(newest||"None yet"):empty;
}
function setView(list){$("map-workspace").hidden=list;$("list-workspace").hidden=!list;$("map-view").setAttribute("aria-pressed",String(!list));$("list-view").setAttribute("aria-pressed",String(list));if(list){renderList();}else if(state.map){state.map.invalidateSize();refreshLabels();}}
function photoControl(r,container,auto=false,onLayout=()=>{}){
 if(r.has_approved_photo!==true)return;
 const btn=node("button","View approved photo");btn.type="button";const msg=node("p","");msg.className="record-photo-status";msg.setAttribute("role","status");
 let loaded=false,busy=false;
 async function load(){if(loaded||busy)return;busy=true;btn.disabled=true;msg.textContent="Loading approved photo…";
 try{const cfg=window.GRRR_CONFIG;const res=await fetch(cfg.url+"/functions/v1/grrr-photos",{method:"POST",headers:{apikey:cfg.publishableKey,Authorization:"Bearer "+cfg.anonJwt,"Content-Type":"application/json"},body:JSON.stringify({action:"public",submission_id:r.id}),cache:"no-store",signal:AbortSignal.timeout(15000)});if(!res.ok)throw Error("Photo unavailable");const blob=await res.blob();if(blob.type!=="image/jpeg"||blob.size>512000)throw Error("Invalid photo");if(!container.isConnected)return;const img=document.createElement("img");img.className="record-photo";img.alt="Approved road observation photograph";const url=URL.createObjectURL(blob);img.onload=()=>{URL.revokeObjectURL(url);loaded=true;msg.textContent="Approved photograph";btn.hidden=true;onLayout();};img.onerror=()=>{URL.revokeObjectURL(url);img.remove();msg.textContent="Unable to display photo. Retry.";btn.disabled=false;onLayout();};container.append(img);img.src=url;}catch{msg.textContent="Photo unavailable — retry.";btn.disabled=false;onLayout();}finally{busy=false;}}
 btn.addEventListener("click",load);container.append(btn,msg);if(auto)load();
}
function updateDuplicateReport(r){const link=$("recent-duplicate"),help=$("recent-duplicate-help");const url=r?duplicateReportEmail(r,state.roadReady?roadName(r):"Road name unavailable"):null;if(url){link.href=url;link.hidden=false;help.hidden=false;}else{link.removeAttribute("href");link.hidden=true;help.hidden=true;}}
let recentObservation=null;
function renderRecentObservation(){
 const box=$("recent-card"),status=$("recent-status"),photo=$("recent-photo");
 const r=state.recordsLoaded&&!state.recordError?visibleRecords(state.records,{sort:"published"})[0]:null;
 if(!r){recentObservation=null;updateDuplicateReport(null);box.hidden=true;photo.replaceChildren();status.hidden=false;status.textContent=state.recordError?"Recent observations could not be loaded.":state.recordsLoaded?"No published observations yet.":"Loading published observations…";return;}
 const changed=recentObservation?.id!==r.id||recentObservation?.has_approved_photo!==r.has_approved_photo;
 recentObservation=r;status.hidden=true;box.hidden=false;updateDuplicateReport(r);
 $("recent-road").textContent=state.roadReady?roadName(r):state.roadError?"Road name unavailable":"Loading road name…";
 $("recent-category").textContent=(r.category||"other")+" · "+(r.condition||"unknown")+" condition";
 $("recent-category").dataset.category=r.category||"other";$("recent-category").dataset.condition=r.condition||"unknown";
 $("recent-dates").textContent="Observed "+r.observed_on+" · Published "+String(r.published_on).slice(0,10)+correctionLabel(r);
 const description=String(r.description||"");$("recent-description").textContent=description.length>280?description.slice(0,277).trimEnd()+"…":description;
 $("recent-position").textContent="Location: "+r.position;
 $("recent-map").disabled=!state.layer||!state.roads.some(x=>seg(x)===r.segment_id);
 $("recent-update").disabled=!state.roadReady||!state.roads.some(x=>seg(x)===r.segment_id);
 if(changed){photo.replaceChildren();if(r.has_approved_photo===true){photoControl(r,photo,true);}else{const note=node("p","No photograph published for this observation.");note.className="muted";photo.append(note);}}
}
function correctionLabel(r){
 const review=r.source==="Anonymous community observation · automated review"?" · Auto-reviewed · reported":"";
 if(!r.corrected_at)return review;
 const date=new Date(r.corrected_at);
 if(!Number.isFinite(date.getTime()))return review;
 return review+" · Updated "+new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Chicago"}).format(date);
}
$("recent-map").addEventListener("click",()=>{if(recentObservation&&!$("recent-map").disabled){showMapRecord(recentObservation);}});
function openDashboardObservations(category=""){listLimit=30;$("record-search").value="";$("record-category").value=category;$("record-photos").checked=false;$("record-sort").value="published";setView(true);}
$("recent-all").addEventListener("click",()=>openDashboardObservations());
for(const link of document.querySelectorAll("[data-dashboard-category]"))link.addEventListener("click",()=>openDashboardObservations(link.dataset.dashboardCategory));
// Link suggestions by public record ID. Only moderators may change a published entry.
const updateKinds={update:"Suggested update",photo:"Suggested photo",duplicate:"Possible duplicate",resolved:"Reported resolved"};
function updateButton(r,road){
 const b=node("button","Update or add photo");b.type="button";b.className="suggest-update";
 b.disabled=!state.roadReady||!road;
 b.addEventListener("click",()=>startObservationFollowUp(r,road,true,"suggestion"));
 return b;
}
$("recent-update").addEventListener("click",()=>{
 if(recentObservation)startObservationFollowUp(recentObservation,state.roads.find(x=>seg(x)===recentObservation.segment_id),true,"suggestion");
});
function updateLabel(){
 const {record:r,kind}=state.suggestion;
 return updateKinds[kind]+" · "+roadName(r)+" · "+r.observed_on+" · "+r.id.slice(0,8);
}
function renderUpdate(){
 const box=$("update-context"),current=state.suggestion;
 $("photo-hint").textContent=current?"Check the prefilled location against where you observed the condition.":"Photos are optional. HEIC is supported. Limit 20 MB. Allow location for new photos.";
 box.hidden=!current;
 if(!current)return;
 const {record:r,kind}=current;
 $("related-observations").hidden=true;
 $("update-source").textContent=updateLabel();
 $("update-original").textContent=r.category+" · "+String(r.description||r.position).slice(0,155);
 $("update-choices").hidden=kind==="resolved";
 for(const b of $("update-choices").children){
  b.hidden=b.dataset.updateKind==="photo"&&cfg.photoEnabled!==true;
  b.setAttribute("aria-pressed",String(b.dataset.updateKind===kind));
 }
 $("update-help").textContent={
  update:"Describe the change or add a photo. A moderator will review it for this report.",
  photo:"Attach a photo from this location. A moderator will review it before publication.",
  duplicate:"Identify the matching report in your note. A moderator can combine them.",
  resolved:"A moderator will review your resolution for this report."
 }[kind];
}
for(const b of $("update-choices").children)b.addEventListener("click",()=>{
 const kind=b.dataset.updateKind;
 if(!state.suggestion||submitting||evidenceBusy||(kind==="photo"&&cfg.photoEnabled!==true))return;
 if(state.suggestion.kind!==kind){
  state.suggestion.kind=kind;
  resetReview();syncNote();
 }
 // Keep the native picker within this tap, including after a cancellation.
 if(kind==="photo")openPicker(false);
 else if(kind==="duplicate")$("description").focus();
});
$("cancel-update").addEventListener("click",()=>{
 if(!state.suggestion||submitting)return;
 if((evidenceBusy||evidenceBlob||val("description"))&&!window.confirm("Discard your update and its attachments?"))return;
 state.suggestion=null;removeEvidence();$("report").reset();manualDate=false;
 state.pickingReport=false;resetReportLocation();defaultObservationDate();setNoteOpen(false);syncNote();showReport();
});
function showRelatedReports(draft=null){
 // Only suggest matches drawn from the public list. A duplicate receipt may
 // refer to a private submission, so never identify a "matched" submission.
 const road=state.reportRoad||state.reportCandidate?.road;
 const box=$(draft?"duplicate-options":"related-observations");
 box.hidden=true;box.replaceChildren();
 if(!draft)box.open=false;
 if(!road||state.suggestion||state.pickingReport||!state.recordsLoaded)return;
 const matches=state.records.filter(r=>r.segment_id===seg(road));
 if(!matches.length)return;
 const day=draft?.date||$("date").value;
 matches.sort((a,b)=>Number(b.observed_on===day)-Number(a.observed_on===day)||String(b.observed_on).localeCompare(String(a.observed_on)));
 if(draft)box.append(node("strong","Adding information to an existing report?"));
 else box.append(node("summary","Same issue? Update a report on this section"));
 box.append(node("p","Choose a report only if it describes the same issue. Your note and photo will carry over."));
 for(const r of matches.slice(0,5)){
  const card=node("div",""),b=node("button","Update this report");
  b.type="button";b.className="link-duplicate";
  card.append(node("p",r.observed_on+" · "+r.category+" · "+String(r.description||r.position).slice(0,135)),b);
  b.addEventListener("click",()=>{
   if(submitting||state.suggestion||(draft&&reviewed!==draft)||!box.contains(b))return;
   state.suggestion={record:r,kind:"update"};
   if(!document.querySelector('input[name="observation"]:checked'))document.querySelector('input[name="observation"][value="other"]').checked=true;
   box.hidden=true;box.replaceChildren();resetReview();syncNote();showReport();
  });
  box.append(card);
 }
 box.hidden=false;
 if(draft)box.scrollIntoView({block:"nearest"});
}
function startPhotoFollowUp(r,road,present){
 if(r.has_approved_photo!==true)return;
 startObservationFollowUp(r,road,present,"photo");
}
function startObservationFollowUp(r,road,present,kind="observation"){
 if(submitting||evidenceBusy){window.alert("Finish the current submission or photo preparation first.");return;}
 if(!state.roadReady||!road||seg(road)!==r.segment_id||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.id)||typeof present!=="boolean")return;
 const draftExists=Boolean(state.suggestion||state.reportRoad||state.reportCandidate||evidenceBlob||$("position").value.trim()||$("description").value.trim()||document.querySelector('input[name="observation"]:checked'));
 if(draftExists&&!window.confirm("Replace your current observation draft with this follow-up?"))return;
 removeEvidence();state.locationRequest++;state.pickingReport=false;state.manualPin=false;
 state.suggestion={record:r,kind:present?"update":"resolved"};
 // Do not convert an old photo pin or approximate location into a newly measured location.
 proposeReportRoad(road);
 $("position").value=String(r.position||"").slice(0,180);
 document.querySelector('input[name="observation"][value="other"]').checked=true;
 const d=new Date(),day=[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
 $("date").max=day;$("date").value=day;manualDate=false;
 if(kind==="suggestion"){
  $("description").value="";syncNote();state.map?.closePopup();showReport();return;
 }
 $("description").value="Follow-up to published observation "+r.id+": "+(kind==="photo"?(present?"The photographed condition is still present.":"The photographed condition is no longer present."):(present?"The reported condition is still present.":"The reported issue has been resolved."));
 $("submission-status").textContent="Confirm the road and check the position and date. Only submit if you personally observed the current condition.";
 syncNote();state.map?.closePopup();location.hash="contribute";$("update-context").scrollIntoView({block:"start"});
}
function photoFollowUpControls(r,road){
 const box=document.createElement("div");box.className="photo-follow-up";
 box.append(node("strong","Is the photographed condition still there?"));
 const actions=document.createElement("div");actions.className="photo-follow-up-actions";
 for(const [present,label] of [[true,"Still there"],[false,"No longer there"]]){
  const button=node("button",label);button.type="button";button.className=present?"follow-up-present":"follow-up-gone";
  button.addEventListener("click",()=>startPhotoFollowUp(r,road,present));actions.append(button);
 }
 box.append(actions,node("p","Updates go to moderators. Only report what you personally observed."));return box;
}
function openObservationGroup(items,focus=false,start=0){
 const map=state.map;
 if(!map||!items.length)return;
 const first=items[start];
 if(focus){
  setView(false);state.manualPin=false;
  map.setView([first.lat,first.lon],Math.max(map.getZoom(),15));
  $("map").scrollIntoView({block:"center"});
 }
 const content=node("div",""),controls=node("div",""),slot=node("div","");
 content.className="photo-map-popup";controls.className="photo-map-nav";
 const prev=node("button","Previous"),next=node("button","Next"),counter=node("span","");
 prev.type=next.type="button";counter.setAttribute("aria-live","polite");
 controls.append(prev,counter,next);controls.hidden=items.length===1;
 content.append(controls,slot);
 const size=map.getSize();
 const popup=L.popup({maxWidth:Math.max(155,Math.min(300,size.x-100)),maxHeight:Math.max(110,size.y-105),autoPan:true,autoPanPaddingTopLeft:[50,15],autoPanPaddingBottomRight:[10,38],className:"grrr-photo-popup"}).setContent(content);
 let frame=0,index=start;
 function refit(){
  if(frame)cancelAnimationFrame(frame);
  frame=requestAnimationFrame(()=>{frame=0;if(map.hasLayer(popup))popup.update();});
 }
 function render(){
  const {record:r,road,lat,lon,approximate}=items[index];
  // Detach the previous item before any pending photo fetch can finish.
  const entry=node("div","");slot.replaceChildren(entry);
  const heading=node("strong",displayRoad(road));
  const summary=node("p",r.observed_on+" · "+r.category+(r.condition&&r.condition!=="unknown"?" · "+r.condition:""));
  summary.textContent+=correctionLabel(r);
  summary.className="recent-category";summary.dataset.category=r.category;summary.dataset.condition=r.condition||"unknown";
  const accuracy=node("p",!approximate?"Reported location · accuracy varies":
   items[index].source==="Approximate road pin"?"Approximate location · rounded road pin":"Approximate location · road section midpoint");
  accuracy.className="pin-location";
  entry.append(heading,summary,node("p",r.description),accuracy);
  counter.textContent=(index+1)+" of "+items.length;prev.disabled=index===0;next.disabled=index===items.length-1;
  popup.setLatLng([lat,lon]);
  if(!map.hasLayer(popup))popup.openOn(map);
  if(r.has_approved_photo===true){
   const holder=node("div","");entry.append(holder);
   photoControl(r,holder,true,refit);
  }
  entry.append(node("p","Position: "+r.position),updateButton(r,road));
  if(r.has_approved_photo===true){
   entry.append(photoFollowUpControls(r,road));
  }else{
   const resolve=node("button","Resolved");resolve.type="button";resolve.className="resolve-observation";
   resolve.addEventListener("click",()=>startObservationFollowUp(r,road,false));
   entry.append(resolve);
  }
  refit();
 }
 prev.addEventListener("click",()=>{if(index>0){index--;render();}});
 next.addEventListener("click",()=>{if(index+1<items.length){index++;render();}});
 render();
}
function observationDateRange(){
 const period=$("photo-period").value,custom=period==="custom";
 $("photo-custom-dates").hidden=!custom;
 if(custom)return {from:$("photo-from").value,to:$("photo-to").value};
 if(period==="all")return {};
 const end=new Date(),start=new Date(end);start.setDate(start.getDate()-Number(period)+1);
 return {from:localDay(start),to:localDay(end)};
}
function observationMarker(items){
 const photo=items.some(p=>p.record.has_approved_photo===true);
 const marker=node("span","");
 marker.className=(photo?"photo-marker":"observation-marker")+(items.some(p=>p.approximate)?" approximate":"");
 marker.dataset.category=items[0].record.category;
 marker.dataset.condition=items[0].record.condition||"unknown";
 const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");
 for(const [key,value] of Object.entries({viewBox:"0 0 24 24",width:20,height:20,"aria-hidden":true,fill:"none",stroke:"currentColor","stroke-width":2,"stroke-linejoin":"round"}))svg.setAttribute(key,value);
 const path=document.createElementNS(ns,"path");
 path.setAttribute("d",photo?"M3 7h4l2-3h6l2 3h4v13H3z":"M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z");
 const circle=document.createElementNS(ns,"circle");
 circle.setAttribute("cx","12");circle.setAttribute("cy",photo?"13":"10");circle.setAttribute("r",photo?"4":"3");
 svg.append(path,circle);marker.append(svg);
 if(items.length>1)marker.append(node("span",String(items.length)));
 return marker;
}
function drawObservationPins(){
 const {map,observationLayer,observationPoints}=state;
 if(!observationLayer)return;
 observationLayer.clearLayers();
 const groups=groupObservationPins(observationPoints,p=>map.project([p.lat,p.lon]));
 for(const items of groups){
  const first=items[0],marker=observationMarker(items);
  const icon=L.divIcon({className:"observation-marker-wrap",html:marker,iconSize:[44,44],iconAnchor:[22,22]});
  const title=items.length===1?displayRoad(first.road)+" · "+first.record.category+" · "+first.record.observed_on+(first.approximate?" · approximate location":""):items.length+" observations · tap to browse";
  const pin=L.marker([first.lat,first.lon],{icon,title,keyboard:true,zIndexOffset:300});
  pin.on("click",e=>{
   if(state.pickingReport||state.manualPin){
    const tap=e.originalEvent?.detail?map.mouseEventToLatLng(e.originalEvent):e.latlng;
    showLocation(tap.lat,tap.lng,null,"Manual pin",state.pickingReport);return;
   }
   openObservationGroup(items);
  });
  pin.addTo(observationLayer);
 }
}
function refreshObservationMap(){
 const status=$("photo-map-status"),range=observationDateRange();
 const invalid=range.from&&range.to&&range.from>range.to;
 $("photo-filter-error").textContent=invalid?"Start date must be on or before end date.":"";
 const withPhotos=$("map-photos").checked,withoutPhotos=$("map-observations").checked;
 const {points,unplaced}=observationLocations(invalid?[]:state.records,state.roads,{...range,withPhotos,withoutPhotos});
 state.observationPoints=points;drawObservationPins();
 if(state.recordError||state.roadError)status.textContent="Observation pins unavailable.";
 else if(!state.recordsLoaded||!state.roadReady)status.textContent="Loading published observations…";
 else if(invalid)status.textContent="";
 else if(!withPhotos&&!withoutPhotos)status.textContent="Observation pins hidden.";
 else{
  const photos=points.filter(p=>p.record.has_approved_photo===true).length;
  status.textContent=points.length+" observation"+(points.length===1?"":"s")+" on map · "+photos+" with photos."+
    (points.some(p=>p.approximate)?" Dashed outlines mark approximate locations.":"")+
    (unplaced?" "+unplaced+" without a mappable road.":"");
 }
}
for(const id of ["map-photos","map-observations","photo-period","photo-from","photo-to"])$(id).addEventListener("change",()=>{
 state.map?.closePopup();refreshObservationMap();
});
function showMapRecord(r,includeGroup=false){
 const road=state.roads.find(x=>seg(x)===r.segment_id);if(!road||!state.map)return;
 const {points}=observationLocations([r],[road]);if(!points.length)return;
 // A direct request to view a record must make its pin visible.
 $(r.has_approved_photo===true?"map-photos":"map-observations").checked=true;
 const {from,to}=observationDateRange();
 if((from&&r.observed_on<from)||(to&&r.observed_on>to))$("photo-period").value="all";
 refreshObservationMap();
 if(includeGroup){
  // At the destination zoom several observations may still share a marker.
  // Open the linked one first, preserving Previous and Next for its neighbors.
  const zoom=Math.max(state.map.getZoom(),15);
  const groups=groupObservationPins(state.observationPoints,p=>state.map.project([p.lat,p.lon],zoom));
  const group=groups.find(items=>items.some(p=>p.record.id===r.id));
  if(group){openObservationGroup(group,true,group.findIndex(p=>p.record.id===r.id));return true;}
 }
 openObservationGroup(points,true);
 return true;
}
function recordCard(r,includeRoad){const item=document.createElement("article");item.className="record";item.dataset.category=r.category;item.dataset.condition=r.condition||"unknown";item.append(node("strong",(includeRoad?roadName(r)+" · ":"")+r.observed_on+" · "+r.category+correctionLabel(r)),node("p",r.description),node("p","Position: "+r.position),node("p","Condition: "+(r.condition||"unknown")+" · Evidence: "+r.evidence_status));const actions=document.createElement("div");actions.className="record-actions";if(state.layer&&state.roads.some(x=>seg(x)===r.segment_id)){const map=node("button",r.has_approved_photo?"View photo on map":"View on map");map.type="button";map.addEventListener("click",()=>showMapRecord(r));actions.append(map);}const contact=node("a","Contact county");contact.className="secondary-action county-email-link";contact.href=countyEmail({road:roadName(r),position:r.position,date:r.observed_on,category:r.category,description:r.description,published:true,id:r.id,photo:r.has_approved_photo===true}).url;actions.append(contact);const resolve=node("button","Resolved");resolve.type="button";resolve.className="resolve-observation";const road=state.roads.find(x=>seg(x)===r.segment_id);resolve.disabled=!state.roadReady||!road;resolve.title="Report that this observation has been resolved; moderator review required";resolve.addEventListener("click",()=>startObservationFollowUp(r,road,false));actions.append(resolve);actions.append(updateButton(r,road));item.append(actions);photoControl(r,item);const info=node("p","Source: "+r.source+" · Record: "+r.id);info.className="muted";item.append(info);return item;}
function renderList(){const box=$("record-list"),count=$("record-count");box.replaceChildren();$("record-more").hidden=true;if(state.recordError){count.textContent="Published records could not be loaded.";return;}if(!state.recordsLoaded){count.textContent="Loading published records…";return;}const records=visibleRecords(state.records,{query:val("record-search"),category:$("record-category").value,photos:$("record-photos").checked,sort:$("record-sort").value,roadName});count.textContent=records.length+" matching published observation"+(records.length===1?"":"s");for(const r of records.slice(0,listLimit))box.append(recordCard(r,true));$("record-more").hidden=records.length<=listLimit;}
$("nav-map").addEventListener("click",()=>setView(false));$("nav-observations").addEventListener("click",()=>setView(true));$("find-road").addEventListener("click",()=>{$("search").focus();});
$("map-view").addEventListener("click",()=>setView(false));$("list-view").addEventListener("click",()=>setView(true));for(const id of ["record-search","record-sort","record-category","record-photos"])$(id).addEventListener(id==="record-search"?"input":"change",()=>{listLimit=30;renderList();});$("record-more").addEventListener("click",()=>{listLimit+=30;renderList();});
let crashIndex;
async function showNearbyCrashes(road) {
 const box=$("nearby-crashes");
 if(!box)return;
 box.replaceChildren();
 if(!road || !seg(road) || state.roads.filter(r=>seg(r)===seg(road)).length!==1)return;
 try {
  crashIndex ??= fetch("safety/by-road.json").then(response=>{
   if(!response.ok)throw Error("Crash snapshot unavailable");
   return response.json();
  });
  const index=await crashIndex;
  const records=index[seg(road)] || [];
  if(state.selected!==road)return;
  const title=document.createElement("h3");
  title.textContent="Nearby crashes ("+records.length+")";
  const note=document.createElement("p");
  note.textContent="KDOT · "+(index.coverage || "All mapped years")+". Nearest road within 100 m of each rounded location.";
  box.replaceChildren(title,note);
  const list=document.createElement("ul");
  list.style.cssText="max-height:12rem;overflow:auto;padding-left:1.2rem";
  const labels={fatal:"Fatal",serious:"Suspected serious injury",other:"Other injury",damage:"Property damage only"};
  for(const [year,severity,distance] of records){
   const row=document.createElement("li");
   row.textContent=year+" · "+labels[severity]+" · ≈ "+distance+" m";
   list.append(row);
  }
  if(records.length)box.append(list);
 } catch {
  crashIndex=null;
  if(state.selected===road)box.textContent="Nearby crash data unavailable.";
 }
}
function history(){
 showNearbyCrashes(state.selected);
 const box=$("history");box.replaceChildren();
 if(state.recordError){box.textContent="Live public records could not be loaded. Try again later.";return;}
 if(!state.recordsLoaded){box.textContent="Loading published records…";return;}
 if(!state.selected){box.textContent="Select a road to view its record.";return;}
 if(!seg(state.selected)||state.roads.filter(r=>seg(r)===seg(state.selected)).length!==1){box.textContent="Source segment ID unavailable; record association is not enabled.";return;}
 const records=state.records.filter(r=>r.segment_id===seg(state.selected)).sort((a,b)=>String(b.observed_on).localeCompare(String(a.observed_on)));
 if(!records.length){box.textContent="No published observations. Road condition and maintenance history are unknown.";return;}
 for(const r of records)box.append(recordCard(r,false));
}
function selectRoad(r,zoom=false){
 state.locationRequest++;state.mapPick=null;state.selected=r;$("confirm-nearest").hidden=true;$("road-name").textContent=label(r);$("road-meta").textContent=(detail(r)?detail(r)+" · ":"")+"Surface: "+(r.properties.RD_RENDER||r.properties.SURFACE||"Unknown")+" · Maintenance jurisdiction unverified";

 $("roads").value=String(r.properties.OBJECTID);
 if(state.layer){state.layer.eachLayer(l=>{const chosen=l.feature.properties.OBJECTID===r.properties.OBJECTID;l.setStyle({color:chosen?"#ffb32b":roadColor(),weight:chosen?12:2.5});if(chosen&&zoom)state.map.fitBounds(l.getBounds(),{maxZoom:15,padding:[25,25]});});}
 history();
}
function listRoads(){
 const q=val("search").toLowerCase();const list=$("roads");list.replaceChildren();
 let matching=state.roads.filter(r=>(displayRoad(r)+" "+ref(r)).toLowerCase().includes(q));
 if(state.roadSort==="distance")matching=matching.map((road,index)=>({road,index,distance:state.roadSortDistances.get(seg(road))??Infinity})).sort((a,b)=>a.distance-b.distance||a.index-b.index).map(x=>x.road);
 for(const r of matching){const distance=state.roadSortDistances.get(seg(r));const o=node("option",(state.roadSort==="distance"?formatRoadDistance(distance)+" · ":"")+displayRoad(r));o.value=String(r.properties.OBJECTID);list.append(o);}
 if(!matching.length){const o=node("option","No matching segments");o.disabled=true;list.append(o);}
 if(state.selected)list.value=String(state.selected.properties.OBJECTID);else list.selectedIndex=-1;
}
function applyRoadSortGPS(lat,lon,accuracy){
 if(!state.roadReady||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return false;
 state.roadSortGPS={lat,lon,accuracy};state.roadSortDistances=new Map(sortRoadsByDistance(state.roads,lat,lon).map(x=>[seg(x.road),x.distance]));state.roadSort="distance";
 $("road-sort-near").setAttribute("aria-pressed","true");$("road-sort-name").setAttribute("aria-pressed","false");$("road-sort-status").textContent="Nearest road sections first"+(Number.isFinite(accuracy)?" · GPS accuracy ±"+Math.round(accuracy)+" m":"")+" · Approximate straight-line distance";listRoads();return true;
}
function sortNearestGPS(){
 if(!state.roadReady||!navigator.geolocation){$("road-sort-status").textContent="GPS or road map unavailable. Road-name sorting remains available.";return;}
 const request=++state.roadSortRequest;$("road-sort-near").disabled=true;$("road-sort-status").textContent="Finding your current GPS location…";
 navigator.geolocation.getCurrentPosition(p=>{if(request!==state.roadSortRequest)return;$("road-sort-near").disabled=false;if(!applyRoadSortGPS(p.coords.latitude,p.coords.longitude,p.coords.accuracy))$("road-sort-status").textContent="GPS location unavailable. Try again.";},e=>{if(request!==state.roadSortRequest)return;$("road-sort-near").disabled=false;$("road-sort-status").textContent=e.code===1?"Location permission denied. Allow GPS access to sort nearby roads.":"GPS unavailable or timed out. Try again.";},{enableHighAccuracy:true,timeout:15000,maximumAge:0});
}
$("road-sort-near").addEventListener("click",sortNearestGPS);
$("road-sort-name").addEventListener("click",()=>{state.roadSortRequest++;state.roadSort="name";state.roadSortGPS=null;state.roadSortDistances.clear();$("road-sort-near").disabled=false;$("road-sort-near").setAttribute("aria-pressed","false");$("road-sort-name").setAttribute("aria-pressed","true");$("road-sort-status").textContent="Sorted by road name.";listRoads();});
async function json(url){const res=await fetch(url,{signal:AbortSignal.timeout(20000)});if(!res.ok)throw new Error("HTTP "+res.status);const data=await res.json();if(data.error)throw new Error(data.error.message||"Source query error");return data;}
// If a report arrives mid-page, take one more complete snapshot after this
// one. Never interleave cursors or let an older response replace newer data.
let recordsLoading=false,refreshQueued=false;
async function loadRecords(){
 if(recordsLoading){refreshQueued=true;return;}
 recordsLoading=true;
 try{
  do{refreshQueued=false;await fetchPublishedRecords();}while(refreshQueued);
 }finally{recordsLoading=false;}
}
async function fetchPublishedRecords(){
 const initial=!state.recordsLoaded;
 try{
 const cfg=window.GRRR_CONFIG;if(!cfg)throw Error("Configuration unavailable");
 const records=[];let cursor=null;const seen=new Set();
 for(;;){
  const params=new URLSearchParams({select:"id,segment_id,observed_on,published_on,corrected_at,category,condition,position,description,activity,severity,evidence_status,source,supersedes,has_approved_photo",order:"id.asc",limit:"500"});
  if(cursor)params.set("id","gt."+cursor);
  const res=await fetch(cfg.url+"/rest/v1/grrr_published?"+params,{headers:{apikey:cfg.publishableKey},cache:"no-store",signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error("HTTP "+res.status);const page=await res.json();if(!Array.isArray(page))throw Error("Invalid records");
  if(!page.length)break;
  for(const row of page){if(typeof row.id!=="string"||seen.has(row.id))throw Error("Invalid record ID");seen.add(row.id);records.push(row);}
  cursor=page.at(-1).id;
 }
 state.records=records;state.recordsLoaded=true;state.recordError=false;$("download-records").disabled=false;
 }catch(e){
  if(!initial)return; // Keep the last complete public snapshot on refresh failure.
  state.recordError=true;
 }
 updateRegistryStats();renderRecentObservation();history();renderList();refreshObservationMap();
 if(initial)showRelatedReports();
}
$("download-records").addEventListener("click",()=>{if(!state.recordsLoaded)return;const blob=new Blob([JSON.stringify({observations:state.records},null,2)],{type:"application/json"});const href=URL.createObjectURL(blob);const a=document.createElement("a");a.href=href;a.download="grrr-published-observations.json";a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);});
function roadColor(){return state.imagery&&state.map?.hasLayer(state.imagery)?"#62e4ff":"#356e79";}
function refreshRoadStyle(){if(state.layer)state.layer.eachLayer(l=>{const chosen=state.selected&&seg(l.feature)===seg(state.selected);l.setStyle({color:chosen?"#ffb32b":roadColor(),weight:chosen?12:2.5});});$("map").classList.toggle("roads-only",!state.map.hasLayer(state.imagery));}
function labelPoint(r){
 const lines=r.geometry.type==="LineString"?[r.geometry.coordinates]:r.geometry.coordinates;let best=null,length=-1;
 for(const line of lines)for(let i=1;i<line.length;i++){const a=state.map.latLngToContainerPoint([line[i-1][1],line[i-1][0]]),b=state.map.latLngToContainerPoint([line[i][1],line[i][0]]),size=a.distanceTo(b),p=a.add(b).divideBy(2);if(size>length&&p.x>30&&p.y>15&&p.x<state.map.getSize().x-30&&p.y<state.map.getSize().y-15){best=p;length=size;}}
 return best?{p:best,length}:null;
}
function refreshLabels(){
 if(!state.labels)return;state.labels.clearLayers();if(!$("road-labels").checked||state.map.getZoom()<12)return;
 const candidates=state.roads.map(r=>({r,at:labelPoint(r)})).filter(x=>x.at&&x.at.length>=12&&label(x.r)!=="Unnamed road").sort((a,b)=>b.at.length-a.at.length||seg(a.r).localeCompare(seg(b.r))),placed=[];
 for(const {r,at} of candidates){const name=label(r),width=Math.min(210,Math.max(50,name.length*6+12));if(placed.some(x=>Math.abs(at.p.x-x.x)<(width+x.width)/2+12&&Math.abs(at.p.y-x.y)<26))continue;
 const icon=L.divIcon({className:"road-name-label",html:node("span",name),iconSize:[width,16],iconAnchor:[width/2,8]});L.marker(state.map.containerPointToLatLng(at.p),{icon,interactive:false,keyboard:false,pane:"roadLabels"}).addTo(state.labels);placed.push({x:at.p.x,y:at.p.y,width});if(placed.length>=180)break;}
}
function nearestRoad(lat,lon){let road=null,distance=Infinity;for(const r of state.roads){const d=distanceToRoad(r,lat,lon);if(d<distance){road=r;distance=d;}}return {road,distance};}
// A map/list selection is only a suggestion. Confirm a frozen copy as part of review.
function renderReportLocation(){
 showRelatedReports();
 clearPhotoChoices();
 const candidate=state.reportCandidate,road=state.reportRoad||candidate?.road;
 const point=state.reportPoint||candidate?.point;
 $("report-location-card").dataset.state=state.reportRoad?"confirmed":candidate?"suggested":"empty";
 $("report-road-status").textContent=road?displayRoad(road):"Where was it?";
 $("report-location").textContent=point?point.source+(Number.isFinite(point.accuracy)?" · ±"+Math.round(point.accuracy)+" m":"")+(candidate?" · Check the road.":""):"";
 $("report-location-methods").hidden=Boolean(road);
 $("report-change-location").hidden=!road;
 $("report-position-field").hidden=!road||Boolean(point);
 $("position").required=!$("report-position-field").hidden;
 $("report-confirm-road").textContent=candidate?"Confirm "+label(road)+" & review":"Review observation";
 $("report-map-guide").hidden=!state.pickingReport;
 $("report-map-instruction").textContent=candidate?displayRoad(candidate.road):"Tap the road at the observation location, or select a road from the list.";
 $("report-map-confirm").hidden=!candidate;
 $("report-map-confirm").textContent=candidate?"Use "+label(candidate.road):"Use this location";
}
function toggleRoadSearch(open){
 $("report-search-panel").hidden=!open;
 $("report-search-toggle").setAttribute("aria-expanded",String(open));
 if(open){state.locationRequest++;clearPhotoChoices();$("report-location").textContent="";$("report-search").focus();}
 else{$("report-search").value="";$("report-more").hidden=true;$("report-matches").replaceChildren();$("report-search-status").textContent="";}
}
function resetReportLocation(){
 state.locationRequest++;state.reportRoad=null;state.reportPoint=null;state.reportCandidate=null;
 $("position").value="";toggleRoadSearch(false);renderReportLocation();resetReview();
}
function proposeReportRoad(road,point=null){
 state.reportRoad=null;state.reportPoint=null;state.reportCandidate={road,point:point?{...point}:null};
 $("position").value="";toggleRoadSearch(false);renderReportLocation();resetReview();
}
function confirmReportRoad(){
 const c=state.reportCandidate;if(!c)return;
 state.locationRequest++;state.reportRoad=c.road;state.reportPoint=c.point;state.reportCandidate=null;
 state.pickingReport=false;state.manualPin=false;renderReportLocation();
}
function showReport(){
 location.hash="contribute";
 $("report-title").focus({preventScroll:true});
 $("contribute").scrollIntoView({block:"start"});
}
function openReportMap(){
 if(!state.roadReady){$("report-location").textContent=state.roadError?"Map unavailable. Reload to retry.":"Road map is loading. Try again shortly.";return;}
 resetReportLocation();state.pickingReport=true;state.manualPin=false;setView(false);state.map.closePopup();
 renderReportLocation();location.hash="explore";$("report-map-guide").scrollIntoView({block:"start"});
}
$("report-map-confirm").addEventListener("click",()=>{confirmReportRoad();resetReview();showReport();});
$("report-map-cancel").addEventListener("click",()=>{
 state.pickingReport=false;state.manualPin=false;resetReportLocation();showReport();
});
$("report-change-location").addEventListener("click",()=>{
 resetReportLocation();clearLocation();$("report-gps").focus();
});
for(const link of document.querySelectorAll('a[href="#contribute"]')){
 link.addEventListener("click",event=>{
  if(submitting)return;
  if(!$("report-another").hidden)startAnother();
  if(state.pickingReport){state.pickingReport=false;state.manualPin=false;renderReportLocation();resetReview();}
  if(!link.matches(".map-report-action,#report-road")||!state.selected)return;
  const current=state.reportRoad||state.reportCandidate?.road;
  const pin=state.reportPoint||state.reportCandidate?.point;
  if(current===state.selected&&(!state.mapPick||(pin?.lat===state.mapPick.lat&&pin?.lon===state.mapPick.lon)))return;
  if(current&&!window.confirm("Replace this report’s location with "+displayRoad(state.selected)+"? Notes and photos will stay.")){
   event.preventDefault();return;
  }
  state.locationRequest++;
  proposeReportRoad(state.selected,state.mapPick);
 });
}

// Match whole numbers and letters, so "V 15" finds the two adjacent V Rd
// sections before the crossing road. Preserve the unique registry segment.
function reportMatches(roads,query){
 const words=s=>s.toLowerCase().match(/[a-z]+|[0-9]+/g)||[];
 const normalized=query.replace(/\bu\.s\.?/gi,"US").replace(/\b(?:county\s*(?:road|rd)|cr)(?=\W|\d)/gi," ").replace(/\bhwy\b/gi,"Highway");
 const terms=words(normalized).filter(s=>!["between","and","rd","road"].includes(s));
 if(!terms.length)return [];
 const direct=[],cross=[];
 for(const road of roads){
  const crossStreets=detail(road).split(" · ")[0];
  const tokens=words(label(road)+" "+(crossStreets.startsWith("PLSS")?"":crossStreets));
  if(terms.every(t=>tokens.some(w=>w===t||(t.length>2&&w.startsWith(t)&&!/^\d/.test(t))))){
   (words(label(road)).includes(terms[0])?direct:cross).push(road);
  }
 }
 return direct.concat(cross);
}
function showRoadMatches(limit=6){
 const query=val("report-search"),list=$("report-matches"),status=$("report-search-status");
 list.replaceChildren();status.textContent="";$("report-more").hidden=true;
 if(!query)return;
 if(!state.roadReady){status.textContent=state.roadError?"Roads unavailable. Reload to retry.":"Loading road sections…";return;}
 const matches=reportMatches(state.roads,query);
 status.textContent=!matches.length?"No match. Try the road number or name.":matches.length>limit?"Showing "+limit+" of "+matches.length+". Add a cross street to narrow the list.":"Choose the section you observed.";
 $("report-more").hidden=matches.length<=limit;
 for(const road of matches.slice(0,limit)){
  const button=node("button",displayRoad(road));button.type="button";button.className="secondary-action";
  button.addEventListener("click",()=>{
   state.locationRequest++;proposeReportRoad(road);confirmReportRoad();$("position").focus();
  });
  list.append(button);
 }
}
$("report-search-toggle").addEventListener("click",()=>toggleRoadSearch($("report-search-panel").hidden));
$("report-search").addEventListener("input",()=>showRoadMatches());
$("report-more").addEventListener("click",()=>{
 const offset=$("report-matches").childElementCount;
 showRoadMatches(offset+10);$("report-matches").children[offset]?.focus();
});
$("report-search").addEventListener("keydown",e=>{
 if(e.key==="Enter"){e.preventDefault();$("report-matches").firstElementChild?.focus();}
});
function clearLocation(){state.locationRequest++;state.location=null;state.mapPick=null;state.photoLocationRevision=null;state.manualPin=false;if(state.locationLayer)state.locationLayer.clearLayers();$("clear-location").disabled=true;$("location-status").textContent="Location cleared."; $("confirm-nearest").hidden=true;}
function showLocation(lat,lon,accuracy,source,forReport=false,preferredRoad=null,photoRev=null){
 if(!state.map||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;
 state.manualPin=false;state.photoLocationRevision=photoRev;state.location={lat,lon,accuracy,source,photoRev};state.selected=null;state.mapPick=null;$("roads").selectedIndex=-1;$("road-name").textContent="No road selected";$("road-meta").textContent="Confirm suggested road or choose the relevant segment.";refreshRoadStyle();history();state.locationLayer.clearLayers();const point=[lat,lon];
 if(Number.isFinite(accuracy)&&accuracy>0)L.circle(point,{radius:accuracy,color:"#1680e7",weight:1,fillOpacity:.13,interactive:false}).addTo(state.locationLayer);
 L.circleMarker(point,{radius:8,color:"white",weight:3,fillColor:source==="Photo GPS"?"#9c3ec5":"#1680e7",fillOpacity:1}).bindTooltip(node("span",source)).addTo(state.locationLayer);
 state.map.setView(point,Math.max(state.map.getZoom(),15));$("clear-location").disabled=false;
 const msg=source+": "+lat.toFixed(6)+", "+lon.toFixed(6)+(Number.isFinite(accuracy)?" (accuracy ±"+Math.round(accuracy)+" m)":" (accuracy unknown)");
 $("location-status").textContent=msg+". A report can include this point after you review it.";
 const match=nearestRoad(lat,lon);const road=preferredRoad||(match.distance<=200?match.road:null);$("confirm-nearest").hidden=forReport||!road;if(!forReport&&road)$("confirm-nearest").textContent="Select "+label(road);if(forReport){if(road){selectRoad(road);proposeReportRoad(road,state.location);}else{resetReportLocation();$("report-location").textContent="No road found within 200 m. Choose the road on the map.";if(state.pickingReport)$("report-map-instruction").textContent="No nearby road found. Tap a road or use the road list.";}}
}
$("confirm-nearest").addEventListener("click",()=>{if(!state.location)return;const {road,distance}=nearestRoad(state.location.lat,state.location.lon);if(road&&distance<=200){selectRoad(road);state.mapPick={...state.location};}});
function locate(forReport=false){
 state.manualPin=false;
 if(forReport){state.pickingReport=false;resetReportLocation();}
 const status=$(forReport?"report-location":"location-status");
 if(!navigator.geolocation||state.roadError){
  status.textContent=state.roadError?"Roads unavailable. Reload to retry.":"GPS unavailable. Search or choose on the map.";return;
 }
 const request=++state.locationRequest;$("clear-location").disabled=false;
 status.textContent="Finding your current location…";
 navigator.geolocation.getCurrentPosition(async p=>{
  if(request!==state.locationRequest)return;
  if(!state.roadReady){status.textContent="Matching your location to a road…";await roadsLoaded;}
  if(request!==state.locationRequest)return;
  if(!state.roadReady){status.textContent="Roads unavailable. Reload to retry.";return;}
  showLocation(p.coords.latitude,p.coords.longitude,p.coords.accuracy,"Current location",forReport);
 },e=>{
  if(request===state.locationRequest)status.textContent=e.code===1?"Location permission denied. Search or choose on the map.":"Location unavailable. Retry, search or use the map.";
 },{enableHighAccuracy:true,timeout:15000,maximumAge:0});
}
$("locate").addEventListener("click",()=>locate(false));$("report-gps").addEventListener("click",()=>locate(true));
$("clear-location").addEventListener("click",clearLocation);
configurePhotoPicker($("photo-location"));
async function photo(file){
 if(!file)return;
 state.manualPin=false;
 const request=++state.locationRequest;
 $("clear-location").disabled=false;
 const status=$("location-status");
 if(file.size>PHOTO_SOURCE_LIMIT){status.textContent="Choose a photo up to 20 MB.";return;}
 const {gps}=await readPhotoTags(file);
 if(request!==state.locationRequest)return;
 if(!gps){status.textContent="No readable GPS tags in this photo. Use current location or a manual pin.";return;}
 if(!state.map){status.textContent="Map is not ready. Try again.";return;}
 showLocation(gps.latitude,gps.longitude,null,"Photo GPS");
}
$("photo-location").addEventListener("change",()=>{const file=$("photo-location").files?.[0];$("photo-location").value="";setView(false);location.hash="explore";photo(file);});
function manual(){if(!state.map)return;setView(false);state.manualPin=true;state.locationRequest++;$("location-status").textContent="Tap the map at your observation location.";location.hash="explore";}
$("manual-pin").addEventListener("click",manual);$("report-pin").addEventListener("click",openReportMap);$("road-labels").addEventListener("change",refreshLabels);

function roadAtPointer(pt,original,project){
 const radius=roadPickRadius(original?.pointerType||(original?.sourceCapabilities?.firesTouchEvents?"touch":""),Boolean(window.matchMedia?.("(pointer: coarse)").matches));
 return state.roadReady?pickRoadAtPoint(state.roads,pt,project,radius,state.selected):null;
}
function projectRoadPoint(c){return state.map.latLngToContainerPoint([c[1],c[0]]);}
function installRoadCursor(map){
 const container=map.getContainer();
 let pointer=null,frame=0,moving=false,points=new WeakMap();
 // Cache projected vertices only while the map stays in the same position.
 function project(c){
  if(!points.has(c))points.set(c,projectRoadPoint(c));
  return points.get(c);
 }
 function update(){
  frame=0;
  const hit=pointer&&!moving&&!state.manualPin&&roadAtPointer(map.mouseEventToContainerPoint(pointer),pointer,project);
  container.style.cursor=hit?"pointer":"";
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(update);}
 function clear(){pointer=null;container.style.cursor="";}
 container.addEventListener("pointermove",e=>{
  if(e.pointerType==="touch"||e.buttons||e.target.closest(".leaflet-control,.leaflet-popup,.leaflet-marker-icon")){clear();return;}
  pointer=e;schedule();
 });
 container.addEventListener("pointerleave",clear);
 container.addEventListener("pointercancel",clear);
 map.on("movestart",()=>{moving=true;container.style.cursor="";});
 map.on("moveend resize",()=>{moving=false;points=new WeakMap();schedule();});
}
function installHighwayHistory(map){
 const toggle=$("highway-toggle"), chooser=$("highway-project"), info=$("highway-info");
 const compare=$("highway-compare"), overview="safety/#work-zones";
 // Keep the centerlines, road selection, photo markers and report pins above this layer.
 const pane=map.createPane("highwayHistory");
 pane.style.zIndex="390";
 pane.style.pointerEvents="none";
 const layer=L.layerGroup().addTo(map);
 let snapshot;

 function populate({projects}){
  const groups=new Map();
  for(const p of projects){
   if(!groups.has(p.route))groups.set(p.route,[]);
   groups.get(p.route).push(p);
  }
  chooser.replaceChildren(new Option("All highways",""));
  for(const [route,group] of [...groups].sort(([a],[b])=>a.localeCompare(b,"en",{numeric:true}))){
   const options=document.createElement("optgroup");
   options.label=route;
   if(group.length>1)options.append(new Option("All "+route+" projects","route:"+route));
   for(const p of group.sort((a,b)=>(b.start||b.end||"").localeCompare(a.start||a.end||""))){
    const year=p.start?.slice(0,4)||(p.end?"Ends "+p.end.slice(0,4):"Undated");
    options.append(new Option([route,year,p.limits||p.title,p.id].filter(Boolean).join(" · "),"project:"+p.id));
   }
   chooser.append(options);
  }
 }

 function draw(zoom){
  layer.clearLayers();
  compare.href=overview;
  const projects=snapshot.projects.filter(p=>!chooser.value||p.route.split(" / ").some(route=>chooser.value==="route:"+route)||chooser.value==="project:"+p.id);
  const latLngs=path=>path.map(([lng,lat])=>[lat,lng]);
  const lines=projects.flatMap(p=>p.paths.map(latLngs));
  const context=projects.flatMap(p=>(p.contextPaths||[]).map(latLngs));
  const style={pane:"highwayHistory",interactive:false,lineCap:"butt",dashArray:"13 6",opacity:1};
  L.polyline(lines,{...style,color:"#653610",weight:11}).addTo(layer);
  L.polyline(lines,{...style,color:"#ffad37",weight:8}).addTo(layer);
  if(context.length){
   const gapStyle={...style,dashArray:"6 6"};
   L.polyline(context,{...gapStyle,color:"#f6edff",weight:11}).addTo(layer);
   L.polyline(context,{...gapStyle,color:"#7738a7",weight:8}).addTo(layer);
  }
  if(zoom)map.fitBounds([...lines,...context].flat(),{maxZoom:15,padding:[24,24]});
  chooser.hidden=false;
  info.replaceChildren();
  if(projects.length===1){
   const p=projects[0];
   compare.href=overview+"/"+encodeURIComponent(p.id);
   const dated=p.start&&p.end&&p.start<=p.end;
   const period=dated?(p.basis==="actual"?"Recorded project dates":"Estimated notice window")+" · "+p.start+" – "+p.end
    :"Start "+(p.start||"unknown")+" · End "+(p.end||"unknown");
   const covered=dated&&Number.isInteger(p.count);
   const flags=Number.isInteger(p.flagged)?"KDOT flagged "+p.flagged+" of these for work zones.":"KDOT work-zone flags unavailable.";
   info.append(node("strong",[p.route,p.title,p.id].filter(Boolean).join(" · ")),
    node("div",p.limits||""),node("div",period),
    node("div",covered?p.count+" state-system "+(p.count===1?"crash":"crashes")+" within 100 m during this period. "+(p.count?flags:"")
     :dated?"Crash comparison unavailable for this period.":"Crash comparison requires both dates."),
    node("small","Project limits are historical. Overlap alone cannot establish cause or active work at the crash site."));
   if(covered && Number.isInteger(p.beforeCount)){
    const total=p.count+p.beforeCount;
    info.append(node("div",total ? p.count+" of "+total+" nearby crashes ("+(100*p.count/total).toFixed(1)+"%) occurred during the project across equal before and during periods." : "No nearby crashes in the two equal periods."));
   }
   if(p.id==="KA-4454-01")info.append(node("small","KDOT omits part of this corridor. Only mapped sections count."));
   if(p.id==="KA-4402-01")info.append(node("small","KDOT’s description says Haskell. The route code and mapped portion are in Gray County."));
   if(context.length){
    info.append(node("div","Purple dashes trace the approximate NG911 US‑50 corridor across a gap in the KDOT project line."));
    if(Number.isInteger(p.contextFlags)&&p.contextPeriod){
     info.append(node("div",p.contextPeriod+" · KDOT flagged "+p.contextFlags+" nearby work-zone "+(p.contextFlags===1?"crash":"crashes")+
      ". This year-only comparison is excluded from the project date overlap count."));
    }
   }
  }else{
   info.append(node("strong",projects.length+" projects · As of "+snapshot.asOf),
    node("div","Choose a project to see dates and nearby crashes. Amber dashes show historical project limits."+
     (context.length?" Purple dashes trace an approximate US‑50 corridor.":"")+" See KanDrive for live closures."));
  }
 }

 chooser.addEventListener("change",()=>draw(true));
 toggle.disabled=false;
 toggle.addEventListener("change",async()=>{
  info.hidden=!toggle.checked;
  if(!toggle.checked){
   layer.clearLayers();
   chooser.hidden=true;
   compare.href=overview;
   return;
  }
  try{
   if(!snapshot){
    info.textContent="Loading highway projects…";
    toggle.disabled=true;
    const data=await json("safety/highways.json");
    if(!data.projects?.length)throw Error("No highway records");
    populate(data);
    snapshot=data;
   }
   draw(false);
  }catch{
   snapshot=null;
   layer.clearLayers();
   toggle.checked=false;
   chooser.hidden=true;
   info.textContent="Highway history unavailable. Check the box to retry.";
  }finally{
   toggle.disabled=false;
  }
 });
 if(toggle.checked)toggle.dispatchEvent(new Event("change"));
}
// Keep this optional overlay isolated from location picking and reporting.
async function installRegistryTerrain(map,roads,manifest,canInspect){
 const host=$("terrain-panel");
 if(!host)return;
 try{
  const {installTerrain}=await import("./terrain/layers.mjs?v=1");
  const controls=installTerrain({
   map,host,roads,canInspect,
   load:async()=>{
    const data=await json("terrain/screen.json?v=20261219");
    if(!manifest.sha256||data.roadSha256!==manifest.sha256)throw Error("Terrain and road versions differ");
    return data;
   },
   onFocus:()=>$("map").scrollIntoView({block:"center"})
  });
  function openTerrain(){
   if(location.hash!=="#terrain")return;
   setView(false);
   controls.open();
   host.scrollIntoView({block:"start"});
  }
  window.addEventListener("hashchange",openTerrain);
  openTerrain();
 }catch{
  const link=node("a","Open terrain and sight distance on the road safety map");
  link.href="safety/#terrain";host.replaceChildren(link);
 }
}
async function loadRoads(){
 if(!window.L){$("report-location").textContent="Road map unavailable. Reload to retry."; $("map-status").textContent="Map library failed to load. Anonymous submissions are unavailable until the road map loads.";state.roadError=true;updateRegistryStats();renderRecentObservation();refreshObservationMap();return;}
 state.map=L.map("map",{maxZoom:19}).setView([37.74,-100.43],10);
 state.imagery=L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",{maxNativeZoom:16,maxZoom:19,attribution:"USDA, USGS The National Map: Orthoimagery"}).addTo(state.map);
 const basemap=$("basemap");basemap.disabled=false;basemap.addEventListener("change",()=>{if(basemap.value==="aerial"){if(!state.map.hasLayer(state.imagery))state.imagery.addTo(state.map);}else if(state.map.hasLayer(state.imagery))state.map.removeLayer(state.imagery);refreshRoadStyle();});
 let failures=0;state.imagery.on("tileerror",()=>{if(++failures===3&&state.map.hasLayer(state.imagery)){$("imagery-status").textContent="Imagery unavailable; Roads only remains available.";}});
 state.map.createPane("roadLabels");state.map.getPane("roadLabels").style.zIndex=450;state.map.getPane("roadLabels").style.pointerEvents="none";
 state.labels=L.layerGroup().addTo(state.map);state.observationLayer=L.layerGroup().addTo(state.map);state.locationLayer=L.layerGroup().addTo(state.map);
 state.map.on("zoomend",drawObservationPins);
 let pinEvent;
 state.map.on("zoomend moveend",refreshLabels);state.map.on("baselayerchange",refreshRoadStyle);state.map.on("click",e=>{
  if(state.pickingReport||state.manualPin)pinEvent=e;
  const r=roadAtPointer(e.containerPoint||state.map.latLngToContainerPoint(e.latlng),e.originalEvent,projectRoadPoint);
  if(state.pickingReport){if(r&&distanceToRoad(r,e.latlng.lat,e.latlng.lng)<=200)showLocation(e.latlng.lat,e.latlng.lng,null,"Manual pin",true,r);else showLocation(e.latlng.lat,e.latlng.lng,null,"Manual pin",true);}
  else if(state.manualPin){state.manualPin=false;showLocation(e.latlng.lat,e.latlng.lng,null,"Manual pin");}
  else if(r){
   selectRoad(r);
   // A wide touch target at low zoom can hit a road far from the tap.
   if(distanceToRoad(r,e.latlng.lat,e.latlng.lng)<=200)state.mapPick={lat:e.latlng.lat,lon:e.latlng.lng,source:"Manual pin"};
  }
 });
 L.control.scale({imperial:true,metric:false}).addTo(state.map);
 try{
 const [data,manifest,plss]=await Promise.all([json("data/gray-roads.geojson"),json("data/gray-roads-manifest.json"),json("data/road-plss.json").catch(()=>null)]);
 if(data.type!=="FeatureCollection"||!Array.isArray(data.features)||!Number.isSafeInteger(manifest.sourceFeatureCount)||manifest.sourceFeatureCount<1||data.features.length!==manifest.sourceFeatureCount)throw Error("Incomplete local road snapshot");
 const roads=data.features;
 const terrainRoads=roads.slice(); // The panel sorts the source array in place.
 if(roads.some(r=>!r.properties||!seg(r)||!r.geometry||!["LineString","MultiLineString"].includes(r.geometry.type))||new Set(roads.map(seg)).size!==roads.length)throw Error("Invalid or duplicate road identifiers");
 for(const r of roads)r.properties.OBJECTID=seg(r);
 const refs=plss?.roadSha===manifest.sha256&&plss?.labels?plss.labels:{};state.roadLabels=buildRoadLabels(roads,refs);const collator=new Intl.Collator("en",{numeric:true,sensitivity:"base"});state.roads=roads.sort((a,b)=>collator.compare(displayRoad(a),displayRoad(b))||ref(a).localeCompare(ref(b)));state.roadReady=true;updateRegistryStats();$("road-sort-near").disabled=false;
 state.layer=L.geoJSON(state.roads,{style:{color:roadColor(),weight:2.5},onEachFeature:(r,l)=>{l.bindTooltip(node("span",displayRoad(r)));}}).addTo(state.map);
 installRoadCursor(state.map);
 void installRegistryTerrain(state.map,terrainRoads,manifest,e=>pinEvent!==e&&!state.pickingReport&&!state.manualPin);
 if(!state.location)state.map.fitBounds(state.layer.getBounds(),{padding:[15,15]});renderRecentObservation();listRoads();refreshLabels();history();renderList();refreshObservationMap();
 $("map-status").textContent=roads.length.toLocaleString()+" provisional road features loaded from the validated public-release snapshot. Maintenance jurisdiction not verified.";
 }catch(e){state.roadReady=false;state.roadError=true;updateRegistryStats();renderRecentObservation();refreshObservationMap();$("map-status").textContent="Road geometry unavailable or incomplete. No condition inference is possible. Try refreshing later.";listRoads();console.warn("Road source:",e);}
 showRoadMatches();if(state.roadReady)installHighwayHistory(state.map);
}
$("search").addEventListener("input",listRoads);
$("roads").addEventListener("change",()=>{const r=state.roads.find(r=>String(r.properties.OBJECTID)===$("roads").value);if(r){selectRoad(r,true);if(state.pickingReport)proposeReportRoad(r);}});
function localDay(d){
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
function defaultObservationDate(){
 $("date").max=$("date").value=localDay(new Date());
}
defaultObservationDate();
const cfg=window.GRRR_CONFIG;
let reviewed=null,widget=null,challenge="",submitting=false,revision=0;
const intakeReady=cfg.intakeEnabled===true&&Boolean(cfg.turnstileSiteKey&&cfg.gatewayUrl);
if(intakeReady){
 $("intake-notice").textContent="Park first. For emergencies, call 911.";
 $("intake-notice").title="Submit anonymously — no account, name or contact information required.";
}
function setNoteOpen(open){
 $("note-field").hidden=!open;
 $("note-toggle").setAttribute("aria-expanded",String(open));
 $("note-toggle").lastChild.textContent=open?"Hide note":val("description")?"Edit note":"Add note";
}
function syncNote(){
 const kind=state.suggestion?.kind;
 const photoReady=Boolean(evidenceBlob&&cfg.photoEnabled===true);
 const required=kind
  ? kind==="duplicate"||(kind!=="photo"&&!photoReady)
  : document.querySelector('input[name="observation"]:checked')?.value==="other";
 $("description").required=required;
 let caption="Note (optional)";
 if(kind==="duplicate")caption="Which other report matches? (required)";
 else if(required)caption=kind?"What changed? (required without a photo)":"Describe what you saw (required)";
 $("note-label").textContent=caption;
 $("note-toggle").hidden=required;
 setNoteOpen(required||Boolean(val("description"))||!$("note-field").hidden);
}
$("note-toggle").addEventListener("click",()=>{
 const open=$("note-field").hidden;setNoteOpen(open);if(open)$("description").focus();
});
for(const radio of document.querySelectorAll('input[name="observation"]'))radio.addEventListener("change",syncNote);

// Photo reports keep the preview in the editor. The standard review path
// stays available and keeps its separate checkbox and county email options.
let inlinePhoto=false,photoTimer;
function showConsentMode(inline){
 inlinePhoto=inline;
 $("photo-consent").hidden=!inline;
 $("standard-consent").hidden=inline;
 $("submit-photo").hidden=!inline;
 $("submit-observation").hidden=inline;
 $("report-confirm-road").classList.toggle("full-review",inline);
 $("report-confirm-road").textContent=inline?"Full review & email options":state.reportCandidate?"Confirm "+label(state.reportCandidate.road)+" & review":"Review observation";
}
function updateSubmit(){
 const blocked=!intakeReady||!reviewed||!challenge||submitting||evidenceBusy;
 const disabled=blocked||inlinePhoto||!$("attested").checked;
 $("submit-observation").disabled=disabled;$("submit-and-county").disabled=disabled;
 $("submit-photo").disabled=blocked||!inlinePhoto||!evidenceBlob||cfg.photoEnabled!==true;
 $("report-editor").disabled=submitting;
 $("report-edit").disabled=submitting;
 $("report-confirm-road").disabled=submitting||evidenceBusy;
 $("report-confirm-road").hidden=$("report-editor").hidden;
 $("attested").disabled=submitting;
}
function clearChallenge(){
 challenge="";
 if(widget!==null&&window.turnstile)window.turnstile.remove(widget);
 widget=null;$("turnstile-widget").style.minHeight="";$("verification-status").textContent="";$("verification-retry").hidden=true;
}
function resetReview(event){
 revision++;reviewed=null;clearChallenge();clearTimeout(photoTimer);
 $("county-draft-actions").hidden=true;$("county-options").open=false;$("county-draft-email").removeAttribute("href");
 $("attested").checked=false;$("submission-confirm").hidden=true;$("report-preview").hidden=true;
 $("report-preview").replaceChildren();$("report-review").hidden=true;$("report-editor").hidden=false;$("report-another").hidden=true;
 $("duplicate-options").hidden=true;$("duplicate-options").replaceChildren();renderUpdate();
 $("report-title").textContent=state.suggestion?"Suggest an update":"Report an observation";$("submission-status").textContent="";
 $("photo-summary").textContent="";showConsentMode(false);updateSubmit();
 if(evidenceBlob&&!evidenceBusy&&intakeReady&&cfg.photoEnabled===true){
  // Invalidate edits immediately. Avoid restarting verification on every keystroke.
  photoTimer=setTimeout(()=>preparePhotoReview(event?.target?.name==="observation"),["description","position"].includes(event?.target?.id)?400:0);
 }
}
function preparePhotoReview(revealSubmit){
 if(!evidenceBlob||evidenceBusy||submitting||reviewed||state.pickingReport||$("report-editor").hidden)return;
 if(!$("report-editor").querySelector('input[name="observation"]:checked')||!$("date").validity.valid)return;
 const draft=readDraft(state.reportCandidate);
 let checked;
 try{checked=buildPayload({...draft,attested:true,challenge:"preview-only"});}catch{return;}
 const road=state.reportRoad||state.reportCandidate.road;
 const category=document.querySelector('input[name="observation"]:checked').dataset.label;
 const preview=$("photo-summary");
 preview.replaceChildren(node("strong",category+" · "+draft.date),node("span",displayRoad(road)),node("span",checked.position));
 if(draft.update_for)preview.prepend(node("strong",updateLabel()));
 if(draft.description||draft.update_for)preview.append(node("span",checked.description));
 reviewed=draft;showConsentMode(true);
 $("submission-confirm").hidden=false;
 prepareChallenge();
 if(revealSubmit){
  const button=$("submit-photo");
  if(button.getBoundingClientRect().bottom>window.innerHeight)button.scrollIntoView({block:"end"});
 }
}
async function prepareChallenge(){
 if(!intakeReady||!reviewed||submitting)return;
 clearChallenge();updateSubmit();const current=++revision;
 const active=()=>current===revision&&Boolean(reviewed);
 const status=$("verification-status");
 const compact=$("turnstile-widget").clientWidth<300;
 // Reserve the challenge area before bringing the photo button into view.
 if(inlinePhoto)$("turnstile-widget").style.minHeight=compact?"140px":"65px";
 status.textContent="Checking your browser…";
 function retry(message){
  if(!active())return;
  challenge="";status.textContent=message;$("verification-retry").hidden=false;updateSubmit();
 }
 try{
  await loadTurnstile();if(!active())return;
  widget=window.turnstile.render("#turnstile-widget",{
   sitekey:cfg.turnstileSiteKey,action:"grrr_observation",
   size:compact?"compact":"normal",
   callback:t=>{if(!active())return;challenge=t;status.textContent="";$("verification-retry").hidden=true;updateSubmit();},
   "expired-callback":()=>retry("Verification expired."),
   "error-callback":()=>retry("Verification unavailable. Check your connection.")
  });
 }catch(e){retry(e.message);}
}
$("verification-retry").addEventListener("click",prepareChallenge);
$("report-edit").addEventListener("click",()=>{if(!submitting){resetReview();showReport();}});
function readDraft(candidate=null){
 const choice=document.querySelector('input[name="observation"]:checked');
 const point=state.reportPoint||candidate?.point;
 const position=point?point.lat.toFixed(6)+", "+point.lon.toFixed(6)+" ("+point.source+")":$("position").value.trim();
 const link=state.suggestion?{update_for:state.suggestion.record.id,update_kind:state.suggestion.kind,hasPhoto:Boolean(evidenceBlob&&cfg.photoEnabled===true)}:{};
 return {...link,choice:choice?.value,segmentId:state.reportRoad?seg(state.reportRoad):candidate?seg(candidate.road):"",date:$("date").value,position,description:$("description").value.trim()};
}
$("report").addEventListener("submit",event=>{
 event.preventDefault();
 if(submitting||evidenceBusy||$("report-editor").hidden)return;
 if(state.pickingReport){setView(false);$("report-map-guide").scrollIntoView({block:"start"});return;}
 if(state.reportCandidate)confirmReportRoad();
 if(!state.reportRoad){
  $("report-location").textContent="Choose GPS, search for a road or pick a point on the map.";
  $("report-gps").focus();return;
 }
 if(!state.reportPoint&&!val("position")){$("position").focus();$("report-location").textContent="Add a nearby intersection or landmark.";return;}
 const draft=readDraft();let checked;
 try{checked=buildPayload({...draft,attested:true,challenge:"preview-only"});}
 catch(e){$("submission-status").textContent=e.message;$("submission-status").focus();return;}
 resetReview();reviewed=draft;
 const category=document.querySelector('input[name="observation"]:checked').dataset.label;
 const countyDraft=countyEmail({road:displayRoad(state.reportRoad),position:checked.position,date:checked.observed_on,category,description:checked.description,photo:Boolean(evidenceBlob)});
 $("county-draft-email").href=countyDraft.url;$("county-draft-actions").hidden=false;
 $("combined-action").hidden=!intakeReady;
 $("report-title").textContent=intakeReady?draft.update_for?"Review your update":"Review observation":"Local preview";
 const preview=$("report-preview");
 preview.replaceChildren(node("strong",category+" · "+checked.observed_on),node("p",displayRoad(state.reportRoad)),node("p",checked.position),node("p",checked.description));
 if(draft.update_for)preview.prepend(node("strong",updateLabel()));
 if(evidenceBlob&&cfg.photoEnabled&&intakeReady){
  const image=new Image();image.src=evidenceUrl;image.alt="Attached photo";preview.append(image);
  if(evidenceName)preview.append(node("p","Selected “"+evidenceName+"”"));
 }
 else if(evidenceBlob)preview.append(node("p","Photo stays on this device."));
 $("report-editor").hidden=true;$("report-review").hidden=false;preview.hidden=false;
 if(intakeReady){$("submission-confirm").hidden=false;prepareChallenge();}
 updateSubmit();showReport();
});
$("attested").addEventListener("change",updateSubmit);
$("report-editor").addEventListener("input",resetReview);
function startAnother(){
 defaultObservationDate();resetReview();showReport();
}
$("report-another").addEventListener("click",startAnother);
function showReceipt(){
 const linked=Boolean(state.suggestion);state.suggestion=null;renderUpdate();
 $("report").reset();manualDate=false;defaultObservationDate();
 state.reportCandidate=null;state.reportRoad=null;state.reportPoint=null;
 clearLocation();
 renderReportLocation();setNoteOpen(false);syncNote();
 $("report-title").textContent=linked?"Update received":"Observation received";
 $("report-editor").hidden=true;$("report-confirm-road").hidden=true;$("report-another").hidden=false;$("combined-action").hidden=true;
 showReport();
}
async function submitReviewed(sendToCounty=false,photoConsent=false){
 if(!intakeReady||submitting||evidenceBusy||!reviewed||!challenge)return;
 if(photoConsent){
  if(!inlinePhoto||sendToCounty||!evidenceBlob||cfg.photoEnabled!==true||$("submit-photo").disabled)return;
  // Only the explicit photo confirmation button accepts the visible summary.
  if(state.reportCandidate)confirmReportRoad();
 }else if(inlinePhoto||!$("attested").checked)return;
 if(JSON.stringify(readDraft())!==JSON.stringify(reviewed)){resetReview();$("submission-status").textContent="Observation changed. Review it again.";return;}
 let p;try{p=buildPayload({...reviewed,attested:true,challenge});}catch(e){$("submission-status").textContent=e.message;return;}
 // Keep the display name with this upload even after the editor is reset.
 // Only the compressed image bytes go into the request.
 const submittedRevision=revision,submittedBlob=evidenceBlob,submittedName=submittedBlob?evidenceName:"";
 const photoLabel=submittedName?"“"+submittedName+"”":"the photo";
 const countyDraftUrl=$("county-draft-email").getAttribute("href");
 submitting=true;updateSubmit();$("submission-status").textContent=submittedBlob&&cfg.photoEnabled?"Uploading "+photoLabel+"…":"Sending for review…";
 let receipt;
 try{
  if(cfg.photoEnabled===true&&submittedBlob){
   const bytes=new Uint8Array(await submittedBlob.arrayBuffer());let raw="";
   for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
   p.photo=btoa(raw);
  }
  receipt=await sendObservation(cfg,p);
 }catch(e){
  const error=e.message||"Receipt not confirmed. Review before retrying.";
  if(e.rejected===true){
   $("submission-status").textContent=(p.update_for?"Update":"Report")+" wasn’t saved. "+error;
  }else{
   $("submission-status").textContent=submittedBlob&&cfg.photoEnabled&&!e.code?"Upload unconfirmed for "+photoLabel+". "+error:error;
  }
  if(e.code==="possible_duplicate"&&reviewed){
   // A repeated click cannot resolve a duplicate. Leave the draft editable
   // and require a new review after linking it to a specific public report.
   revision++;clearChallenge();showRelatedReports(reviewed);return;
  }
  challenge="";$("verification-retry").hidden=false;
  if(widget!==null)window.turnstile.reset(widget);
  return;
 }finally{submitting=false;updateSubmit();}
 // Once the gateway has accepted a report, never suggest resending on a display or mail error.
 if(revision===submittedRevision){
  removeEvidence();
  if(countyDraftUrl){$("county-draft-email").href=countyDraftUrl;$("county-draft-actions").hidden=false;}
  showReceipt();
 }
 // The shared receipt confirms intake only. Only the published view can
 // supply the public report, including its redacted location and photo flag.
 let message=p.update_for?"Update received for moderator review.":
  "Report received. Routine new reports may appear immediately after automatic checks. Moderators review the rest.";
 if(receipt==="received_text_only_photo_failed"){
  message+=" The photo upload was not confirmed"+(submittedName?" for "+photoLabel:"")+". Do not resubmit the same observation.";
 }else if(receipt==="received_pending_review"&&p.photo&&submittedBlob){
  message="Uploaded "+photoLabel+". Your photo needs moderator approval before publication. "+message;
 }
 $("submission-status").textContent=message;
 loadRecords().catch(()=>{}); // Display failures must never trigger a submission retry.
 if(sendToCounty&&countyDraftUrl){
  $("submission-status").textContent+=" Opening your email draft. Please review it and press Send in your email app. If it does not open, use Contact the county.";
  try{window.location.href=countyDraftUrl;}catch{/* Keep the manual draft link available. */}
 }
}
$("submit-observation").addEventListener("click",()=>submitReviewed(false));
$("submit-photo").addEventListener("click",()=>submitReviewed(false,true));
$("submit-and-county").addEventListener("click",()=>submitReviewed(true));
let evidenceUrl=null,evidenceBlob=null,evidenceName="",evidenceRevision=0,evidenceBusy=false;
let cameraStarted=null,manualDate=false,photoDate=false,photoRequest=null;
const picker=$("evidence-photo");
let photoSelection=0;
$("date").addEventListener("input",()=>{
 manualDate=true;photoDate=false;$("date-source").textContent="";
});
function openPicker(camera){
 if(submitting||evidenceBusy)return;
 picker.value="";
 cameraStarted=camera?Date.now():null;
 // Only a new capture can use the phone's current location.
 configurePhotoPicker(picker,camera);
 picker.click();
}
$("take-photo").addEventListener("click",()=>openPicker(true));
$("choose-photo").addEventListener("click",()=>openPicker(false));
picker.addEventListener("cancel",()=>{cameraStarted=null;});
function clearPhotoChoices(){
 $("photo-roads").replaceChildren();$("photo-roads").hidden=true;
}
function removeEvidence(){
 const rev=evidenceRevision++;
 const owned=state.reportPoint?.photoRev===rev||state.reportCandidate?.point?.photoRev===rev;
 evidenceBusy=false;clearPhotoChoices();
 if(owned)resetReportLocation();
 else if(photoRequest===state.locationRequest&&!state.reportRoad&&!state.reportCandidate)$("report-location").textContent="";
 photoRequest=null;
 if(photoDate)defaultObservationDate();
 photoDate=false;$("date-source").textContent="";
 if(evidenceUrl)URL.revokeObjectURL(evidenceUrl);
 evidenceUrl=null;evidenceBlob=null;evidenceName="";resetReview();if(state.suggestion)syncNote();
 $("evidence-preview").removeAttribute("src");$("evidence-preview").hidden=true;
 $("remove-evidence").hidden=true;picker.value="";
 $("evidence-status").textContent="";$("photo-hint").hidden=false;
}
$("remove-evidence").addEventListener("click",removeEvidence);
async function readPhotoTags(file){
 if(!file.size||file.size>PHOTO_SOURCE_LIMIT)return {};
 try{
  const bytes=await file.arrayBuffer();
  return {gps:window.GRRRPhotoGPS.readGPS(bytes),captureDate:window.GRRRPhotoGPS.readDate?.(bytes)};
 }catch{return {};}
}
function freshPosition(){
 return new Promise((resolve,reject)=>{
  if(!navigator.geolocation){reject(new Error("GPS unavailable"));return;}
  navigator.geolocation.getCurrentPosition(p=>resolve(p.coords),reject,{enableHighAccuracy:true,maximumAge:0,timeout:12000});
 });
}
async function findPhotoRoad(gps,fresh,rev,request){
 // Cancel on replacement, deletion, manual choice or a newer location request.
 const current=()=>rev===evidenceRevision&&request===state.locationRequest&&!state.reportRoad&&!state.reportCandidate&&!state.pickingReport;
 if(!current())return;
 photoRequest=request;
 const status=$("report-location"),source=gps?"Photo GPS":"Current location";
 if(!gps){
  if(!fresh){status.textContent="No photo location. Choose where you took it.";return;}
  status.textContent="Finding your location…";
  try{gps=await freshPosition();}
  catch{if(current())status.textContent="Couldn’t get GPS. Search for the road or use the map.";return;}
  if(!current())return;
 }
 if(!state.roadReady){status.textContent="Finding the road…";await roadsLoaded;}
 if(!current())return;
 if(!state.roadReady){status.textContent="Roads unavailable. Reload to retry.";return;}
 const {latitude:lat,longitude:lon,accuracy}=gps;
 const point={lat,lon,accuracy,source,photoRev:rev};
 const {options,automatic}=photoRoads(sortRoadsByDistance(state.roads,lat,lon),accuracy);
 if(!options.length){
  status.textContent=accuracy>200?"GPS is too imprecise. Select the road.":"No nearby road found. Search or use the map.";
  return;
 }
 // Match locally without recentering the imagery layer on the photo.
 if(automatic){proposeReportRoad(options[0].road,point);return;}
 status.textContent=options.length>1?"Which section did you photograph?":"Check this nearby road or select another.";
 const list=$("photo-roads");list.hidden=false;
 for(const {road,distance} of options){
  const button=node("button",displayRoad(road)+" · "+Math.round(distance)+" m away");
  button.type="button";button.className="secondary-action";
  button.addEventListener("click",()=>{
   if(!current())return;
   proposeReportRoad(road,point);confirmReportRoad();
  });
  list.append(button);
 }
}
picker.addEventListener("change",async()=>{
 const file=picker.files?.[0],started=cameraStarted,selectedAt=Date.now();
 cameraStarted=null;
 if(!file||submitting)return;
 // Keep a working attachment until the new file has decoded successfully.
 const selection=++photoSelection;
 let rev=evidenceRevision;
 const current=()=>selection===photoSelection&&rev===evidenceRevision;
 const canLocate=()=>!state.reportRoad&&!state.reportCandidate&&!state.pickingReport&&$("report-search-panel").hidden;
 if(!evidenceBlob&&canLocate()){
  state.locationRequest++;
  $("report-location").textContent="";
 }
 const before=state.locationRequest;
 const name=photoDisplayName(file);
 evidenceBusy=true;updateSubmit();$("remove-evidence").hidden=false;
 $("evidence-status").textContent=name?"Preparing “"+name+"”…":"Preparing photo…";$("photo-hint").hidden=true;
 try{
  const [compressed,{gps,captureDate}]=await Promise.all([compressPhoto(file),readPhotoTags(file)]);
  if(!current())return;
  const unchanged=before===state.locationRequest;
  const url=URL.createObjectURL(compressed);
  removeEvidence();
  rev=evidenceRevision;
  const suggest=unchanged&&canLocate();
  const request=suggest?++state.locationRequest:state.locationRequest;
  evidenceBlob=compressed;evidenceUrl=url;evidenceName=name;
  $("evidence-preview").src=evidenceUrl;$("evidence-preview").hidden=false;
  const today=localDay(new Date(selectedAt));
  $("date").max=today;
  const {date,fresh}=photoContext({cameraStarted:started,selectedAt,modified:file.lastModified,captureDate,today});
  if(!manualDate){
   photoDate=true;$("date").value=date;
   $("date-source").textContent=!date?"Select the date you took this photo.":captureDate?"Date from photo":"Today · new photo";
  }
  $("remove-evidence").hidden=false;$("photo-hint").hidden=true;
  $("evidence-status").textContent=(name?"Selected “"+name+"”":"Photo selected")+
   (cfg.photoEnabled&&intakeReady?"":". Preview only. Photo stays on this device.");
  if(suggest)findPhotoRoad(gps,fresh,rev,request).catch(()=>{
   if(rev===evidenceRevision&&request===state.locationRequest)$("report-location").textContent="Choose the road manually.";
  });
 }catch(e){
  if(current()){
   picker.value="";
   $("remove-evidence").hidden=!evidenceBlob;
   $("evidence-status").textContent=(e.message||"Couldn’t prepare photo. Try a JPEG.")+
    (evidenceBlob?(evidenceName?" “"+evidenceName+"” is still attached.":" The previous photo is still attached."):"");
  }
 }finally{
  if(current()){evidenceBusy=false;resetReview();if(state.suggestion)syncNote();}
 }
});
window.addEventListener("pagehide",()=>{if(evidenceBlob||evidenceBusy||reviewed)removeEvidence();});
// An observation link only selects from the public registry already loaded here.
// Do not steal the view from someone who started navigating while it loaded.
async function followObservationLink(records,roads){
 const ids=new URLSearchParams(location.search).getAll("observation");
 if(!ids.length||(location.hash&&location.hash!=="#explore"))return;
 const events=["pointerdown","wheel","keydown","click","input","hashchange","pagehide"];
 let cancelled=false;
 const cancel=()=>{cancelled=true;};
 for(const type of events)window.addEventListener(type,cancel,{capture:true,passive:true});
 await Promise.allSettled([records,roads]);
 for(const type of events)window.removeEventListener(type,cancel,true);
 if(cancelled||state.pickingReport||state.suggestion||state.manualPin)return;
 const valid=ids.length===1&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(ids[0]);
 const ready=state.recordsLoaded&&!state.recordError;
 const record=valid&&ready&&state.records.find(r=>r.id===ids[0].toLowerCase());
 if(record&&state.roadReady&&state.layer){
  try{if(showMapRecord(record,true))return;}
  catch{/* Keep the public card available when the map fails to render. */}
 }
 const result=record?recordCard(record,true):node("p",ready?
  "This observation is unavailable. You can still explore published observations below.":
  "Could not load the shared observation. Reload the page to try again.");
 if(!record)result.setAttribute("role","status");
 result.tabIndex=-1;
 $("map-workspace").before(result);
 result.focus({preventScroll:true});
 result.scrollIntoView({block:"start"});
}
renderReportLocation();
const recordsLoaded=loadRecords(),roadsLoaded=loadRoads();
followObservationLink(recordsLoaded,roadsLoaded);
