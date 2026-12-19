import assert from 'node:assert/strict';import fs from 'node:fs';const html=fs.readFileSync('index.html','utf8'),app=fs.readFileSync('app.js','utf8');const form=html.split('<form id="report">')[1].split('</form>')[0];assert.equal((form.match(/type="file"/g)||[]).length,1);assert.equal((form.match(/class="report-step"/g)||[]).length,3);assert(form.includes('id="report-confirm-road"'));assert(!app.includes('"report-photo"'));assert(app.includes('Promise.all([compressPhoto(file)'));assert(app.includes('request!==state.locationRequest'));assert(app.includes('submittedBlob=evidenceBlob'));console.log('PASS: single photo picker, three steps, GPS race guards and frozen attachment snapshot');

assert(form.includes('id="report-location-card"'));assert(form.includes('id="report-change-location"'));assert(!form.includes('id="road-ref"'));assert(html.includes('id="report-map-guide"'));assert(html.includes('id="report-map-confirm"'));assert(app.includes('segmentId:state.reportRoad?seg(state.reportRoad):""'));assert(app.includes('const point=state.reportPoint;'));assert(app.includes('if(!state.reportRoad)'));assert(app.includes('state.reportRoad=c.road;state.reportPoint=c.point;'));assert(app.includes('showLocation(e.latlng.lat,e.latlng.lng,null,"Manual pin",true,r)'));console.log('PASS: explicit report confirmation, independent report selection, guided map pin and hidden technical segment ID');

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
