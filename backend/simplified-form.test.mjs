import {configurePhotoPicker,photoDisplayName,compressPhoto} from "../photo-evidence.mjs";
import assert from 'node:assert/strict';import fs from 'node:fs';const html=fs.readFileSync('index.html','utf8'),app=fs.readFileSync('app.js','utf8');const form=html.split('<form id="report">')[1].split('</form>')[0];assert.equal((form.match(/type="file"/g)||[]).length,1);assert.equal((form.match(/class="report-step"/g)||[]).length,3);assert(form.includes('id="report-confirm-road"'));assert(!app.includes('"report-photo"'));assert(app.includes('Promise.all([compressPhoto(file)'));assert(app.includes('request!==state.locationRequest'));assert(app.includes('submittedBlob=evidenceBlob'));console.log('PASS: single photo picker, three steps, GPS race guards and frozen attachment snapshot');

assert(form.includes('id="report-location-card"'));assert(form.includes('id="report-change-location"'));assert(!form.includes('id="road-ref"'));assert(html.includes('id="report-map-guide"'));assert(html.includes('id="report-map-confirm"'));assert(app.includes('segmentId:state.reportRoad?seg(state.reportRoad):candidate?seg(candidate.road):""'));assert(app.includes('const point=state.reportPoint||candidate?.point;'));assert(app.includes('if(!state.reportRoad)'));assert(app.includes('state.reportRoad=c.road;state.reportPoint=c.point;'));assert(app.includes('showLocation(e.latlng.lat,e.latlng.lng,null,"Manual pin",true,r)'));console.log('PASS: explicit report confirmation, independent report selection, guided map pin and hidden technical segment ID');

// Exercise the running search against the whole road inventory, including
// exact number/letter matches, cross streets and common mobile shorthand.
const {default:vm}=await import("node:vm");
const {buildRoadLabels}=await import("../road-labels.mjs");
const roads=JSON.parse(fs.readFileSync("data/gray-roads.geojson","utf8")).features;
const id=r=>"ng911:"+r.properties.NGSEGID.trim();
const labels=buildRoadLabels(roads);
const context=vm.createContext({
 label:r=>r.properties.LABEL,
 detail:r=>labels.get(id(r))?.detail||""
});
function extract(from,to){
 const start=app.indexOf(from),end=app.indexOf(to,start+1);
 assert(start>=0&&end>start);return app.slice(start,end);
}
// Check the actual request delivered to the browser, including when a
// previous picker closes without dispatching a cancel event.
{
 const gallery=form.match(/<input[^>]*id="evidence-photo"[^>]*>/)[0];
 const moderator=fs.readFileSync("moderator.html","utf8").match(/<input[^>]*id="attachment"[^>]*>/)[0];
 for(const input of [gallery,moderator]){
  assert.match(input,/accept="image\/\*"/);
  assert.doesNotMatch(input,/\bcapture\b/);
 }
 const events={},opens=[];
 const picker={
  accept:gallery.match(/accept="([^"]+)"/)[1],
  addEventListener(name,fn){events[name]=fn;},
  setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},
  click(){opens.push([this.accept,this.capture,this.value]);this.value="old.jpg";}
 };
 const browser=vm.createContext({
  $:id=>id==="evidence-photo"?picker:{addEventListener(name,fn){events[id]=fn;}},
  submitting:false,evidenceBusy:false,cameraStarted:null,Date:{now:()=>1234},configurePhotoPicker
 });
 vm.runInContext(extract('const picker=$("evidence-photo")','function clearPhotoChoices('),browser);
 events["take-photo"]();assert.equal(browser.cameraStarted,1234);
 events.cancel();assert.equal(browser.cameraStarted,null);
 events["take-photo"]();events["choose-photo"]();assert.equal(browser.cameraStarted,null);
 events["choose-photo"]();events["take-photo"]();
 const camera=["image/*","environment",""],library=["image/*",undefined,""];
 assert.deepEqual(opens,[camera,camera,library,library,camera]);
 browser.submitting=true;events["choose-photo"]();assert.equal(opens.length,5);
 browser.submitting=false;
 browser.configurePhotoPicker=(el,camera)=>configurePhotoPicker(el,camera,"Mozilla/5.0 (Android 17; Mobile) Firefox/152.0");
 events["choose-photo"]();events["take-photo"]();events["choose-photo"]();
 const files=[undefined,undefined,""];
 assert.deepEqual(opens.slice(-3),[files,camera,files]);
 assert.equal(browser.cameraStarted,null);
 assert.match(fs.readFileSync("moderator.js","utf8"),/configurePhotoPicker\(\$\("attachment"\)\)/);
 assert.equal(configurePhotoPicker(picker,false,"Android"),true);
 assert.equal(picker.accept,undefined);
 assert.equal(picker.capture,undefined);
 assert.equal(configurePhotoPicker(picker,false,"iPhone"),false);
 assert.equal(picker.accept,"image/*");
 await assert.rejects(compressPhoto({type:"application/pdf",size:150}),/Unsupported photo/);
}
console.log("PASS: Android Files for additions, camera capture for new photos, image validation retained");
{
 let tap,selected=0,changes=0;
 const button={dataset:{updateKind:"photo"},addEventListener:(_,callback)=>{tap=callback;}};
 const ctx=vm.createContext({
  $:()=>({children:[button]}),cfg:{photoEnabled:true},submitting:false,evidenceBusy:false,
  state:{suggestion:{kind:"update"}},resetReview:()=>changes++,syncNote(){},
  openPicker:camera=>{assert.equal(camera,false);selected++;}
 });
 vm.runInContext(extract('for(const b of $("update-choices").children)b.addEventListener','$("cancel-update").addEventListener'),ctx);
 tap();assert.equal(ctx.state.suggestion.kind,"photo");assert.equal(selected,1);
 tap();assert.equal(selected,2);assert.equal(changes,1);
 ctx.submitting=true;tap();ctx.submitting=false;
 ctx.evidenceBusy=true;tap();ctx.evidenceBusy=false;
 ctx.cfg.photoEnabled=false;tap();ctx.cfg.photoEnabled=true;
 ctx.state.suggestion=null;tap();assert.equal(selected,2);
}
console.log("PASS: Add photo opens files in one tap and can reopen after cancel");
const search=vm.runInContext(extract("function reportMatches(","function showRoadMatches(")+"\nreportMatches",context);
const near=search(roads,"V and 15");
assert.equal(near.length,4);
assert.equal(new Set(near.map(id)).size,4);
assert(near.slice(0,2).every(r=>r.properties.LABEL==="V Rd"));
assert(near.slice(2).every(r=>r.properties.LABEL==="15 Rd"));
assert.deepEqual(near.map(id),search(roads,"County Road V & CR 15").map(id));
assert(search(roads,"U.S. 56").some(r=>r.properties.LABEL==="Us Highway 56"));
assert.equal(search(roads,"").length,0);
assert.equal(search(roads,"NoSuchRoad").length,0);
assert(search(roads,"1").every(r=>!/^1\d+ Rd$/.test(r.properties.LABEL)||/\b1 Rd\b/.test(context.detail(r))));

// Simulate map navigation and a new manual pin while a review is open.
let allow=false,replaced=0;
const state={locationRequest:0,selected:near[1],reportRoad:near[0],mapPick:{lat:37.6,lon:-100.4,source:"Manual pin"}};
const mapCtx=vm.createContext({
 state,submitting:false,$:()=>({hidden:true}),window:{confirm:()=>allow},
 document:{querySelectorAll:()=>[{addEventListener:(_,fn)=>{mapCtx.click=fn;},matches:()=>true}]},
 displayRoad:r=>r.properties.LABEL,
 proposeReportRoad:(road,point)=>{replaced++;assert.equal(road,near[1]);assert.equal(point,state.mapPick);}
});
vm.runInContext(extract("for(const link of document.querySelectorAll('a[href=", "function reportMatches("),mapCtx);
let cancelled=false;
mapCtx.click({preventDefault(){cancelled=true;}});
assert(cancelled);assert.equal(replaced,0);assert.equal(state.locationRequest,0);
allow=true;mapCtx.click({});assert.equal(replaced,1);assert.equal(state.locationRequest,1);
console.log("PASS: direct road search, named crossings, mobile aliases and intentional draft location changes");

// Camera captures can use the local day. Opening the gallery, an old file,
// or a contradictory original date must never trigger a phone GPS request.
const {photoContext,photoRoads}=await import("../photo-context.mjs");
const today="2026-12-18",selectedAt=Date.parse(today+"T15:00:00Z");
const camera={cameraStarted:selectedAt-9000,selectedAt,modified:selectedAt-1000,today};
assert.deepEqual(photoContext(camera),{fresh:true,date:today});
for(const patch of [{cameraStarted:null},{modified:0},{modified:selectedAt-60000},
 {modified:selectedAt+60000},{cameraStarted:selectedAt-610000}]){
 assert.deepEqual(photoContext({...camera,...patch}),{fresh:false,date:""});
}
for(const captureDate of ["2023-08-05","2026-12-19","1890-02-02"]){
 assert.deepEqual(photoContext({...camera,captureDate}),{fresh:false,date:captureDate==="2023-08-05"?captureDate:""});
}
assert.deepEqual(photoContext({...camera,cameraStarted:null,captureDate:today}),{fresh:false,date:today});
const hits=(...distances)=>distances.map((distance,i)=>({distance,road:near[i]}));
assert(photoRoads(hits(6,45),5).automatic);
assert(photoRoads(hits(6,45)).automatic);
assert(!photoRoads(hits(40,150),5).automatic);
assert(!photoRoads(hits(6,150),60).automatic);
assert(!photoRoads(hits(3,20),25).automatic);
const junction=photoRoads(hits(2,2,3,5,150),4);
assert(!junction.automatic);assert.equal(junction.options.length,4);
assert.equal(photoRoads(hits(202),4).options.length,0);
assert.equal(photoRoads(hits(1),250).options.length,0);
assert.deepEqual(photoRoads([],5),{automatic:false,options:[]});
console.log("PASS: capture freshness, gallery dates, GPS uncertainty and junction choices");

// Only the explicit photo confirmation can submit an inline preview. The
// unmodified report, photo, consent and browser verification must all agree.
const submitSource=extract("async function submitReviewed(",'$("submit-observation").addEventListener');
async function quickSubmit(overrides={},consent=true,combined=false){
 const payloads=[],fields={};
 const draft={choice:"damage",date:today,position:"37.69, -100.4",segmentId:id(near[0])};
 const env=vm.createContext({
  $:key=>fields[key]??={getAttribute:()=>null,checked:false},
  intakeReady:true,submitting:false,evidenceBusy:false,reviewed:draft,challenge:"test-token",
  inlinePhoto:true,evidenceBlob:new Blob(["image"]),evidenceName:"field-128.jpg",cfg:{photoEnabled:true},revision:1,
  state:{reportCandidate:{road:near[0]}},confirmReportRoad(){env.state.reportCandidate=null;},
  readDraft:()=>draft,buildPayload:input=>input,updateSubmit(){},resetReview(){},btoa,
  sendObservation:async(cfg,payload)=>{payloads.push(payload);return "received_pending_review";},
  removeEvidence(){env.evidenceName="";env.evidenceBlob=null;},showReceipt(){},loadRecords:async()=>{},...overrides
 });
 const submit=vm.runInContext(submitSource+"\nsubmitReviewed",env);
 await submit(combined,consent);
 return payloads;
}
const [payload]=await quickSubmit();
assert.equal(payload.attested,true);assert.equal(payload.photo,btoa("image"));
assert.equal(payload.challenge,"test-token");
assert.doesNotMatch(JSON.stringify(payload),/field-128\.jpg|evidenceName|filename/i);
for(const patch of [{challenge:""},{inlinePhoto:false},{cfg:{photoEnabled:false}},{evidenceBlob:null},
 {evidenceBusy:true},{submitting:true},{readDraft:()=>({choice:"other"})}]){
 assert.equal((await quickSubmit(patch)).length,0);
}
assert.equal((await quickSubmit({},false)).length,0);
assert.equal((await quickSubmit({},true,true)).length,0);
console.log("PASS: photo confirmation requires an unchanged preview, attachment and valid challenge");

for(const section of [form.split('id="standard-consent"')[1].split('</div>')[0],
 form.split('id="photo-terms"')[1].split('</p>')[0]]){
 assert.match(section,/immediately after automatic checks/);
 assert.match(section,/approximate pin/);
 assert.match(section,/standardize wording and categorize “Other” when the condition is clear/);
 assert.match(section,/moderator/i);assert.match(section,/photos/i);assert.match(section,/updates/i);
}
const status={},controls=key=>key==="submission-status"?status:{checked:true,getAttribute:()=>null};
let refreshes=0;
const accepted={$:controls,loadRecords:async()=>{refreshes++;throw Error("Offline");}};
assert.equal((await quickSubmit(accepted)).length,1);
assert.equal(refreshes,1);assert.match(status.textContent,/may appear immediately/);
assert.match(status.textContent,/photo needs moderator approval/);assert.doesNotMatch(status.textContent,/not yet public/i);
assert.match(status.textContent,/^Uploaded “field-128\.jpg”\./);
await quickSubmit({...accepted,inlinePhoto:false,evidenceBlob:null},false);
assert.match(status.textContent,/Report received/);assert.doesNotMatch(status.textContent,/photo|Uploaded|field-128\.jpg/);
await quickSubmit({...accepted,sendObservation:async()=>"received_text_only_photo_failed"});
assert.match(status.textContent,/photo upload was not confirmed for “field-128\.jpg”\. Do not resubmit/);
assert.doesNotMatch(status.textContent,/Uploaded|photo needs moderator approval/);
await quickSubmit({...accepted,buildPayload:input=>({...input,update_for:"parent"})});
assert.match(status.textContent,/Update received for moderator review/);assert.doesNotMatch(status.textContent,/immediately/);
assert.match(status.textContent,/^Uploaded “field-128\.jpg”\./);
assert.equal(refreshes,4);
await quickSubmit({...accepted,widget:null,sendObservation:async()=>{throw Error("Offline");}});
assert.match(status.textContent,/Upload unconfirmed for “field-128\.jpg”\. Offline/);assert.equal(refreshes,4);
assert.doesNotMatch(status.textContent,/Uploaded/);
await quickSubmit({...accepted,evidenceName:"",sendObservation:async()=>"received_pending_review"});
assert.match(status.textContent,/^Uploaded the photo\./);
await quickSubmit({...accepted,evidenceName:"<Q> & α.jpg",inlinePhoto:false},false);
assert.match(status.textContent,/^Uploaded “<Q> & α\.jpg”\./);
assert.equal(status.innerHTML,undefined);
console.log("PASS: receipts distinguish updates and photo failures without claiming public status or retrying");

// A concurrent intake queues one fresh snapshot. Public pins and counts
// come only from the view, even on partial pages or a failed refresh.
{
 const state={recordsLoaded:false,recordError:false,records:[]},renders=[];
 const cfg={url:"https://fixture.invalid",publishableKey:"public"};
 const env=vm.createContext({state,window:{GRRR_CONFIG:cfg},URLSearchParams,AbortSignal,$:()=>({}),
  updateRegistryStats:()=>renders.push("stats"),renderRecentObservation:()=>renders.push("recent"),
  history:()=>renders.push("history"),renderList:()=>renders.push("list"),
  refreshObservationMap:()=>renders.push("map"),showRelatedReports:()=>renders.push("suggestions")});
 const load=vm.runInContext(extract("let recordsLoading=",'$("download-records").addEventListener')+"\nloadRecords",env);
 const label=vm.runInContext(extract("function correctionLabel(",'$("recent-map").addEventListener')+"\ncorrectionLabel",env);
 const record={id:"new",source:"Anonymous community observation · automated review",evidence_status:"reported"};
 const page=rows=>({ok:true,json:async()=>rows});
 let release,requests=0;
 env.fetch=async(url,opts)=>{
  assert.equal(opts.cache,"no-store");assert(url.startsWith(cfg.url+"/rest/v1/grrr_published?"));
  if(++requests===1)return new Promise(resolve=>{release=resolve;});
  return page(url.includes("&id=gt.")?[]:[record]);
 };
 const initial=load();
 await load();await load();assert.equal(requests,1);
 release(page([]));await initial;assert.equal(requests,3);
 const widgets=["stats","recent","history","list","map"];
 assert.deepEqual(renders,[...widgets,"suggestions",...widgets]);
 assert.equal(state.records[0],record);assert.equal(state.recordError,false);
 assert.match(label(record),/Auto-reviewed · reported/);assert.equal(label({}),"");
 assert.match(label({...record,corrected_at:"2026-12-18T12:00:00Z"}),/Auto-reviewed · reported · Updated 2026-12-18/);
 env.fetch=async url=>url.includes("&id=gt.")?{ok:false,status:503}:page([{id:"partial"}]);
 await load();assert.equal(state.records[0],record);assert.equal(state.recordError,false);
}
console.log("PASS: coalesced public refresh, automatic labels and last complete data preserved on failure");

// A pending phone location must not win over a newer gallery image, and
// removing the image must clear only its own location prompt.
let changePhoto,resolvePhone,matchedPhoto=false;
const photoFields={};
const tag={latitude:37.69,longitude:-100.40};
const photoEnv=vm.createContext({
 photoDisplayName,
 state:{locationRequest:0,roadReady:true},submitting:false,evidenceBusy:false,evidenceRevision:0,photoSelection:0,
 evidenceUrl:null,evidenceBlob:null,evidenceName:"",photoRequest:null,cameraStarted:null,manualDate:false,photoDate:false,
 picker:{files:[{name:"C:\\fakepath\\gallery/IMG_\u202e220.jpg",lastModified:0}],addEventListener:(event,fn)=>{if(event==="change")changePhoto=fn;}},
 $:key=>photoFields[key]??={hidden:true,removeAttribute(){},replaceChildren(){}},
 navigator:{geolocation:{getCurrentPosition(ok){resolvePhone=ok;}}},
 URL:{createObjectURL:()=>"blob:photo",revokeObjectURL(){}},
 cfg:{photoEnabled:true},intakeReady:true,localDay:()=>today,photoContext,
 readPhotoTags:async()=>({gps:tag,captureDate:"2023-08-05"}),compressPhoto:async()=>new Blob(["fixture"]),
 resetReportLocation(){photoEnv.state.locationRequest++;},resetReview(){},updateSubmit(){},
 async findPhotoRoad(gps,fresh,rev,request){assert.equal(request,photoEnv.state.locationRequest);assert.equal(gps,tag);assert(!fresh);matchedPhoto=true;},
 showLocation(){throw Error("Stale GPS overwrote photo");},roadsLoaded:Promise.resolve(),defaultObservationDate(){}
});
vm.runInContext(extract("function locate(","$(\"locate\").addEventListener")+
 extract("function clearPhotoChoices(","$(\"remove-evidence\").addEventListener")+
 extract('picker.addEventListener("change"', 'window.addEventListener("pagehide"')+
 "\nlocate(true);",photoEnv);
const earlier=photoEnv.state.locationRequest;
await changePhoto();assert(matchedPhoto);
assert.equal(photoEnv.evidenceName,"IMG_ 220.jpg");
assert.equal(photoFields["evidence-status"].textContent,"Selected “IMG_ 220.jpg”");
assert(photoEnv.state.locationRequest>earlier);
await resolvePhone({coords:{latitude:38,longitude:-101,accuracy:6}});
assert.equal(photoFields.date.value,"2023-08-05");
const priorBlob=photoEnv.evidenceBlob,priorUrl=photoEnv.evidenceUrl;
photoEnv.picker.files=[{name:"corrupt-file.png",lastModified:0}];
photoEnv.compressPhoto=async()=>{throw Error("Cannot decode this file.");};
await changePhoto();
assert.equal(photoEnv.evidenceBlob,priorBlob);
assert.equal(photoEnv.evidenceUrl,priorUrl);
assert.equal(photoFields.date.value,"2023-08-05");
assert.equal(photoEnv.evidenceName,"IMG_ 220.jpg");
assert.match(photoFields["evidence-status"].textContent,/“IMG_ 220.jpg” is still attached/);
assert.equal(photoEnv.evidenceBusy,false);
// A slow replacement must not undo a later removal.
let finishDecoding;
photoEnv.compressPhoto=()=>new Promise(resolve=>{finishDecoding=resolve;});
const pendingPick=changePhoto();
photoEnv.removeEvidence();
finishDecoding(new Blob(["too late"]));await pendingPick;
assert.equal(photoEnv.evidenceBlob,null);
assert.equal(photoEnv.evidenceName,"");
assert.equal(photoFields["evidence-preview"].hidden,true);
photoEnv.photoRequest=photoEnv.state.locationRequest;
photoFields["report-location"].textContent="Finding your location…";
photoEnv.removeEvidence();
assert.equal(photoFields["report-location"].textContent,"");
photoFields["report-location"].textContent="Newer manual choice";
photoEnv.removeEvidence();
assert.equal(photoFields["report-location"].textContent,"Newer manual choice");
console.log("PASS: gallery choice invalidates older GPS and clears only photo prompts");

for(const linked of [false,true]){
 let tries=0;
 await quickSubmit({...accepted,widget:null,
  buildPayload:input=>linked?{...input,update_for:"parent"}:input,
  sendObservation:async()=>{tries++;throw Object.assign(Error("Choose a smaller photo."),{code:"photo_too_large_after_normalization",rejected:true});},
  removeEvidence(){assert.fail("lost the draft after a rejection");},
  showReceipt(){assert.fail("displayed a successful receipt for a rejection");}
 });
 assert.equal(tries,1);
 assert.equal(status.textContent,(linked?"Update":"Report")+" wasn’t saved. Choose a smaller photo.");
}
console.log("PASS: confirmed rejections retain the photo and report with clear next steps");
