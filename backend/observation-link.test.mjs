import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import vm from "node:vm";
import {observationLocations,groupObservationPins} from "../photo-map.mjs";

const app=readFileSync("app.js","utf8");
function extract(first,last){
 const begin=app.indexOf("function "+first+"("),end=app.indexOf("function "+last+"(",begin);
 assert(begin>=0&&end>begin);
 return app.slice(begin,end);
}
const source=[
 extract("openObservationGroup","observationDateRange"),
 extract("showMapRecord","renderList"),
 app.slice(app.indexOf("async function followObservationLink("),app.lastIndexOf("renderReportLocation();")),
 "followObservationLink"
].join("\n");
const id="ab123456-abcd-4def-8155-102030405060";
const road={properties:{NGSEGID:"road"},geometry:{type:"LineString",coordinates:[[-100,37],[-100,37.02]]}};
const shared={id,segment_id:"ng911:road",observed_on:"2026-12-10",category:"surface",
 description:"Shared report",position:"37.005, -100 (Photo GPS)",has_approved_photo:true};
const newer={...shared,id:"aa123456-abcd-4def-8155-102030405060",observed_on:"2026-12-15",
 description:"Newer neighbor",position:"37.0051, -100 (Manual pin)",has_approved_photo:false};

function fixture(search="?observation="+id,hash="#explore"){
 const seen={photos:[],listeners:new Map()};
 const node=(tag,textContent="")=>({
  tag,textContent,children:[],dataset:{},
  append(...children){this.children.push(...children);},
  replaceChildren(...children){this.children=children;},
  before(child){seen.fallback=child;},
  focus(){seen.focused=this;},
  scrollIntoView(){seen.scrolled=this;},
  addEventListener(type,fn){this[type]=fn;},
  setAttribute(k,v){this[k]=v;}
 });
 const elements={},$=key=>elements[key]??=node(key);
 const map={
  getZoom:()=>10,getSize:()=>({x:400,y:510}),hasLayer:()=>false,
  project:([lat,lon],z)=>{assert.equal(z,15);return {x:lon*1e5,y:lat*1e5};},
  setView:([lat,lon],zoom)=>{seen.view=[lat,lon,zoom];}
 };
 const popup={
  setContent(content){seen.content=content;return this;},
  setLatLng([lat,lon]){seen.pin=[lat,lon];},openOn(){}
 };
 const state={map,layer:{},recordsLoaded:true,roadReady:true,roads:[road],records:[newer,shared]};
 const window={
  addEventListener(t,f){seen.listeners.set(t,f);},
  removeEventListener(t,f){if(seen.listeners.get(t)===f)seen.listeners.delete(t);}
 };
 const follow=vm.runInNewContext(source,{
  state,window,location:{search,hash},URLSearchParams,$,node,document:{createElement:node},
  observationLocations,groupObservationPins,L:{popup:()=>popup},requestAnimationFrame:()=>0,
  seg:r=>"ng911:"+r.properties.NGSEGID,roadName:()=>"Road 1",displayRoad:()=>"Road 1",
  setView:()=>{},correctionLabel:()=>"",observationDateRange:()=>({from:"2026-12-14"}),
  refreshObservationMap(){state.observationPoints=observationLocations(state.records,state.roads).points;},
  updateButton:()=>node("button"),photoFollowUpControls:()=>node("div"),countyEmail:()=>({url:"mailto:"}),
  photoControl(r,container,auto=false){seen.photos.push([r.id,auto]);}
 });
 return {state,seen,follow,$};
}

test("a shared link waits for both loads and targets the exact photo inside an overlapping group",async()=>{
 const {follow,seen,$}=fixture("?fbclid=abc&observation="+id.toUpperCase());
 let finish;
 const pending=follow(Promise.resolve(),new Promise(done=>{finish=done;}));
 await Promise.resolve();
 assert(!seen.content);
 finish();await pending;
 assert.deepEqual(seen.view,[37.005,-100,15]);
 assert.deepEqual(seen.pin,[37.005,-100]);
 assert.deepEqual(seen.photos,[[id,true]]);
 assert.equal($("map-photos").checked,true);
 assert.equal($("photo-period").value,"all");
 const [nav,slot]=seen.content.children;
 assert.equal(nav.children[1].textContent,"2 of 2");
 assert.equal(slot.children[0].children[2].textContent,"Shared report");
 nav.children[0].click();
 assert.equal(slot.children[0].children[2].textContent,"Newer neighbor");
 assert.equal(seen.listeners.size,0);
});

test("a public record remains readable without Leaflet, road data or a mappable segment",async()=>{
 for(const patch of [{map:null},{layer:null,roadReady:false},{roads:[]},{map:{getZoom(){throw Error("Map failed");}}}]){
  const {follow,state,seen}=fixture("?observation="+id,"");
  Object.assign(state,patch);await follow();
  assert.equal(seen.fallback.tag,"article");
  assert.equal(seen.fallback.children[1].textContent,"Shared report");
  assert.match(seen.fallback.children[2].textContent,/37\.005/);
  assert.equal(seen.focused,seen.fallback);
  assert.deepEqual(seen.photos,[[id,false]]);
 }
});

test("ambiguous, malformed, missing and offline links never substitute another observation",async()=>{
 for(const search of ["?observation="+id+"&observation="+id,"?observation=%3Cscript%3E","?observation="+id.replace("ab","bb"),"?observation="]){
  const {follow,seen}=fixture(search);
  await follow();
  assert.equal(seen.fallback.role,"status");
  assert.match(seen.fallback.textContent,/unavailable/);
  assert(!seen.fallback.textContent.includes("<script>"));
  assert(!seen.content);
 }
 const {follow,seen,state}=fixture();
 state.recordError=true;
 await follow();
 assert.match(seen.fallback.textContent,/Reload/);
 assert(!seen.content);
});

test("no normal visit, navigation or in-progress report is interrupted",async()=>{
 const interactions=["pointerdown","keydown","input","hashchange","pagehide"];
 for(const [search,hash,event] of [["","#explore"],["?observation="+id,"#contribute"],...interactions.map(t=>["?observation="+id,"#explore",t])]){
  const {follow,seen}=fixture(search,hash);
  const pending=follow();
  if(event)seen.listeners.get(event)();
  await pending;
  assert(!seen.content&&!seen.fallback);
  assert.equal(seen.listeners.size,0);
 }
});
