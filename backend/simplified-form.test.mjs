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
  submitting:false,cameraStarted:null,Date:{now:()=>1234}
 });
 vm.runInContext(extract('const picker=$("evidence-photo")','function clearPhotoChoices('),browser);
 events["take-photo"]();assert.equal(browser.cameraStarted,1234);
 events.cancel();assert.equal(browser.cameraStarted,null);
 events["take-photo"]();events["choose-photo"]();assert.equal(browser.cameraStarted,null);
 events["choose-photo"]();events["take-photo"]();
 const camera=["image/*","environment",""],library=["image/*",undefined,""];
 assert.deepEqual(opens,[camera,camera,library,library,camera]);
 browser.submitting=true;events["choose-photo"]();assert.equal(opens.length,5);
}
console.log("PASS: camera and gallery use the same image filter with capture only for a new photo");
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
  inlinePhoto:true,evidenceBlob:new Blob(["image"]),cfg:{photoEnabled:true},revision:1,
  state:{reportCandidate:{road:near[0]}},confirmReportRoad(){env.state.reportCandidate=null;},
  readDraft:()=>draft,buildPayload:input=>input,updateSubmit(){},resetReview(){},btoa,
  sendObservation:async(cfg,payload)=>{payloads.push(payload);return "received_pending_review";},
  removeEvidence(){},showReceipt(){},...overrides
 });
 const submit=vm.runInContext(submitSource+"\nsubmitReviewed",env);
 await submit(combined,consent);
 return payloads;
}
const [payload]=await quickSubmit();
assert.equal(payload.attested,true);assert.equal(payload.photo,btoa("image"));
assert.equal(payload.challenge,"test-token");
for(const patch of [{challenge:""},{inlinePhoto:false},{cfg:{photoEnabled:false}},{evidenceBlob:null},
 {evidenceBusy:true},{submitting:true},{readDraft:()=>({choice:"other"})}]){
 assert.equal((await quickSubmit(patch)).length,0);
}
assert.equal((await quickSubmit({},false)).length,0);
assert.equal((await quickSubmit({},true,true)).length,0);
console.log("PASS: photo confirmation requires an unchanged preview, attachment and valid challenge");

// A pending phone location must not win over a newer gallery image, and
// removing the image must clear only its own location prompt.
let changePhoto,resolvePhone,matchedPhoto=false;
const photoFields={};
const tag={latitude:37.69,longitude:-100.40};
const photoEnv=vm.createContext({
 state:{locationRequest:0,roadReady:true},submitting:false,evidenceBusy:false,evidenceRevision:0,photoSelection:0,
 evidenceUrl:null,evidenceBlob:null,photoRequest:null,cameraStarted:null,manualDate:false,photoDate:false,
 picker:{files:[{lastModified:0}],addEventListener:(event,fn)=>{if(event==="change")changePhoto=fn;}},
 $:key=>photoFields[key]??={hidden:true,removeAttribute(){},replaceChildren(){}},
 navigator:{geolocation:{getCurrentPosition(ok){resolvePhone=ok;}}},
 URL:{createObjectURL:()=>"blob:photo",revokeObjectURL(){}},
 cfg:{photoEnabled:true},intakeReady:true,localDay:()=>today,photoContext,
 readPhotoTags:async()=>({gps:tag,captureDate:"2023-08-05"}),compressPhoto:async()=>new Blob(["fixture"]),
 resetReportLocation(){photoEnv.state.locationRequest++;},resetReview(){},updateSubmit(){},
 findPhotoRoad(gps,fresh,rev,request){assert.equal(request,photoEnv.state.locationRequest);assert.equal(gps,tag);assert(!fresh);matchedPhoto=true;},
 showLocation(){throw Error("Stale GPS overwrote photo");},roadsLoaded:Promise.resolve(),defaultObservationDate(){}
});
vm.runInContext(extract("function locate(","$(\"locate\").addEventListener")+
 extract("function clearPhotoChoices(","$(\"remove-evidence\").addEventListener")+
 extract('picker.addEventListener("change"', 'window.addEventListener("pagehide"')+
 "\nlocate(true);",photoEnv);
const earlier=photoEnv.state.locationRequest;
await changePhoto();assert(matchedPhoto);
assert(photoEnv.state.locationRequest>earlier);
await resolvePhone({coords:{latitude:38,longitude:-101,accuracy:6}});
assert.equal(photoFields.date.value,"2023-08-05");
const priorBlob=photoEnv.evidenceBlob,priorUrl=photoEnv.evidenceUrl;
photoEnv.compressPhoto=async()=>{throw Error("Cannot decode this file.");};
await changePhoto();
assert.equal(photoEnv.evidenceBlob,priorBlob);
assert.equal(photoEnv.evidenceUrl,priorUrl);
assert.equal(photoFields.date.value,"2023-08-05");
assert.match(photoFields["evidence-status"].textContent,/previous photo is still attached/);
assert.equal(photoEnv.evidenceBusy,false);
// A slow replacement must not undo a later removal.
let finishDecoding;
photoEnv.compressPhoto=()=>new Promise(resolve=>{finishDecoding=resolve;});
const pendingPick=changePhoto();
photoEnv.removeEvidence();
finishDecoding(new Blob(["too late"]));await pendingPick;
assert.equal(photoEnv.evidenceBlob,null);
assert.equal(photoFields["evidence-preview"].hidden,true);
photoEnv.photoRequest=photoEnv.state.locationRequest;
photoFields["report-location"].textContent="Finding your location…";
photoEnv.removeEvidence();
assert.equal(photoFields["report-location"].textContent,"");
photoFields["report-location"].textContent="Newer manual choice";
photoEnv.removeEvidence();
assert.equal(photoFields["report-location"].textContent,"Newer manual choice");
console.log("PASS: gallery choice invalidates older GPS and clears only photo prompts");
