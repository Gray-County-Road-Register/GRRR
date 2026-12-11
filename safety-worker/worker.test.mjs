import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import worker,{acquire,deriveIntersections,collect,getJSON,ROAD_LAYER,ROAD_ITEM,CRASH_LAYER} from "./worker.mjs";
const p=[-100.4,37.8];
const feature=(id,properties,geometry)=>({type:"Feature",properties:{OBJECTID:id,...properties},geometry});
const road=(id,xy,extra={})=>feature(id,{NGSEGID:"r"+id,COUNTY_L:"GRAY",COUNTY_R:"GRAY",...extra},{type:"LineString",coordinates:[p,xy]});
const roads=[road(1,[-100.41,37.8]),road(2,[-100.39,37.8]),road(3,[-100.4,37.81])];
const crashes=Array.from({length:38},(_,i)=>feature(i+1,{ACCIDENT_KEY:"crash"+i,ACC_COUNTY:"GRAY",ACC_YEAR:String(2016+i%5),ACC_SEVERITY:"INJURY",MOST_SERIOUS_INJURY:"D",STATE_SYSTEM_IND:"N"},i<34?{type:"Point",coordinates:p}:null));
const mock=({duplicate=false,changed=false,badCounty=false,itemUrl=ROAD_LAYER,dropYear=null,crashRows=crashes,roadRows=roads}={})=>{
 let reads=0;
 return async (url,q)=>{
  if(url.includes("/sharing/"))return {id:ROAD_ITEM,access:"public",url:itemUrl};
  const r=url.startsWith(ROAD_LAYER), rows=r?roadRows:(dropYear?crashRows.map(f=>f.properties.ACC_YEAR===dropYear?{...f,properties:{...f.properties,ACC_YEAR:"2021"}}:f):crashRows);
  if(!url.endsWith("/query"))return {geometryType:r?"esriGeometryPolyline":"esriGeometryPoint",objectIdField:"OBJECTID",maxRecordCount:2,fields:Object.keys(rows[0].properties).map(name=>({name}))};
  if(q.returnCountOnly)return {count:rows.length};
  if(q.returnIdsOnly){const ids=rows.map(f=>f.properties.OBJECTID);if(!r&&changed&&++reads>1)ids[0]=999;return {objectIds:ids};}
  const ids=q.objectIds.split(",").map(Number);
  const features=rows.filter(f=>ids.includes(f.properties.OBJECTID)).map(f=>structuredClone(f));
  if(!r&&duplicate&&features.length>1)features[1].properties.ACCIDENT_KEY=features[0].properties.ACCIDENT_KEY;
  if(!r&&badCounty)features[0].properties.ACC_COUNTY="FORD";
  return {type:"FeatureCollection",features};
 };
};
test("paginated retrieval preserves all records and null geometries",async()=>{
 const x=await acquire("crashes",mock());
 assert.equal(x.data.features.length,38);
 assert.equal(x.data.features.filter(f=>!f.geometry).length,4);
});
test("reject duplicate stable keys, incorrect counties and changing inventories",async()=>{
 await assert.rejects(acquire("crashes",mock({duplicate:true})),/duplicate/);
 await assert.rejects(acquire("crashes",mock({badCounty:true})),/classification/);
 await assert.rejects(acquire("crashes",mock({changed:true})),/inventory changed/);
});
test("derive three-leg candidate and never assert confirmed grade",()=>{
 const x=deriveIntersections({features:roads});
 assert.equal(x.features.length,1);
 assert.equal(x.features[0].properties.leg_count,3);
 assert.equal(x.features[0].properties.grade_status,"unverified");
 assert.equal(deriveIntersections({features:roads.slice(0,2)}).features.length,0);
});
test("flag conflicting endpoint elevation codes",()=>{
 const x=deriveIntersections({features:[road(1,[-100.41,37.8],{ELEV_F:0}),road(2,[-100.39,37.8],{ELEV_F:1}),roads[2]]});
 assert.equal(x.features[0].properties.grade_status,"conflicting_elevation_codes");
});
test("Cloudflare schedules the acquisition for Sunday at 11 UTC",()=>{
 const config=readFileSync(new URL("./wrangler.toml",import.meta.url),"utf8");
 assert.match(config,/^crons\s*=\s*\["0 11 \* \* SUN"\]$/m);
});
const sha256=body=>createHash("sha256").update(body).digest("hex");
const priorKey="runs/prior/crashes.geojson";
const bucket=()=>{
 const body=JSON.stringify({type:"FeatureCollection",features:crashes});
 const prior={
  counts:{roads:3,crashes:38,crashesGeoreferenced:34},
  files:{"crashes.geojson":{key:priorKey,sha256:sha256(body)}}
 };
 const data=new Map([["latest.json",JSON.stringify(prior)],[priorKey,body]]);
 return {
  data,
  async get(key){
   const value=data.get(key);
   if(value===undefined)return null;
   return {etag:sha256(value),json:async()=>JSON.parse(value),text:async()=>value};
  },
  async put(key,value,{onlyIf}={}){
   if(onlyIf?.etagMatches && onlyIf.etagMatches!==sha256(data.get(key)))return null;
   if(onlyIf?.get?.("If-None-Match")==="*" && data.has(key))return null;
   data.set(key,value);
   return {etag:sha256(value)};
  }
 };
};
test("same-count replacement or transfer of a location cannot erase crash history",async()=>{
 const replaced=structuredClone(crashes);
 replaced[37].properties.ACCIDENT_KEY="replacement";
 const moved=structuredClone(crashes);
 moved[37].geometry=moved[0].geometry;
 moved[0].geometry=null;
 for(const crashRows of [replaced,moved]){
  const b=bucket(), before=new Map(b.data);
  await assert.rejects(collect({SAFETY_ARCHIVE:b},{get:mock({crashRows})}),/Historical crash (key|location)/);
  assert.deepEqual(b.data,before);
 }
});
test("newly located crashes and OID renumbering are allowed",async()=>{
 const crashRows=structuredClone(crashes);
 crashRows[37].geometry={type:"Point",coordinates:p};
 crashRows[0].properties.OBJECTID=100;
 const b=bucket();
 const result=await collect({SAFETY_ARCHIVE:b},{get:mock({crashRows})});
 assert.equal(result.counts.crashesGeoreferenced,35);
});
test("missing or damaged prior crash data blocks all writes",async()=>{
 for(const corrupt of [false,true]){
  const b=bucket();
  if(corrupt)b.data.set(priorKey,"{}");
  else b.data.delete(priorKey);
  const before=new Map(b.data);
  await assert.rejects(collect({SAFETY_ARCHIVE:b},{get:mock()}),/Previous crash snapshot/);
  assert.deepEqual(b.data,before);
 }
});
test("a concurrent publication wins on first and subsequent runs",async()=>{
 for(const firstRun of [true,false]){
  const b=bucket();
  if(firstRun)b.data.clear();
  const roadRows=firstRun?Array.from({length:1985},(_,i)=>road(i+1,[-100.41,37.8])):roads;
  const get=mock({roadRows});
  const racingGet=async(url,q)=>{
   b.data.set("latest.json","newer");
   return get(url,q);
  };
  await assert.rejects(collect({SAFETY_ARCHIVE:b},{get:racingGet}),/Latest snapshot changed/);
  assert.equal(b.data.get("latest.json"),"newer");
 }
});
test("each failed archive write preserves the previous pointer",async()=>{
 for(let failure=1;failure<=5;failure++){
  const b=bucket(), before=b.data.get("latest.json"), put=b.put;
  let writes=0;
  b.put=async(...args)=>{
   if(++writes===failure)throw new Error("write failed");
   return put(...args);
  };
  await assert.rejects(collect({SAFETY_ARCHIVE:b},{get:mock()}),/write failed/);
  assert.equal(b.data.get("latest.json"),before);
 }
});
test("snapshot publishes manifest only after all validated objects exist",async()=>{
 const b=bucket();
 const m=await collect({SAFETY_ARCHIVE:b},{get:mock(),now:new Date("2026-12-10T00:00:00Z"),runId:"test"});
 assert.deepEqual(m.counts,{roads:3,crashes:38,intersections:1,crashesGeoreferenced:34});
 assert.deepEqual(JSON.parse(b.data.get("latest.json")),m);
 for(const f of Object.values(m.files))assert.equal(sha256(b.data.get(f.key)),f.sha256);
});
test("failed acquisition leaves previous accepted pointer unchanged",async()=>{
 const b=bucket(), before=b.data.get("latest.json");
 await assert.rejects(collect({SAFETY_ARCHIVE:b},{get:mock({badCounty:true})}));
 assert.equal(b.data.get("latest.json"),before);
 assert.equal(b.data.size,2);
});
test("duplicated end vertex does not hide an endpoint leg",()=>{
 const dup=feature(3,{NGSEGID:"r3",COUNTY_L:"GRAY",COUNTY_R:"GRAY"},{type:"LineString",coordinates:[p,[...p],[-100.4,37.81]]});
 const x=deriveIntersections({features:[roads[0],roads[1],dup]});
 assert.equal(x.features.length,1);
 assert.equal(x.features[0].properties.leg_count,3);
 const zero=feature(4,{NGSEGID:"r4",COUNTY_L:"GRAY",COUNTY_R:"GRAY"},{type:"LineString",coordinates:[p,[...p]]});
 assert.equal(deriveIntersections({features:[roads[0],roads[1],zero]}).features.length,0);
});
test("road acquisition verifies public item identity",async()=>{
 assert.equal((await acquire("roads",mock())).data.features.length,3);
 await assert.rejects(acquire("roads",mock({itemUrl:"https://services6.arcgis.com/x/arcgis/rest/services/Other/FeatureServer"})),/identity/);
});
test("source host allow-list rejects other hosts and credentials",async()=>{
 const never=async()=>assert.fail("must not fetch");
 await assert.rejects(getJSON("https://example.com/query",{},never),/host/);
 await assert.rejects(getJSON("http://services1.arcgis.com/x",{},never),/host/);
 await assert.rejects(getJSON("https://u:p@services1.arcgis.com/x",{},never),/host/);
});
test("count and historical coverage regressions do not advance latest.json",async()=>{
 const b=bucket(); b.data.set("latest.json",JSON.stringify({counts:{roads:40,crashes:38,crashesGeoreferenced:34}}));
 const before=b.data.get("latest.json");
 await assert.rejects(collect({SAFETY_ARCHIVE:b},{get:mock()}),/regression/);
 const c=bucket();
 await assert.rejects(collect({SAFETY_ARCHIVE:c},{get:mock({dropYear:"2018"})}),/coverage/);
 assert.equal(b.data.get("latest.json"),before); assert.equal(b.data.size,2); assert.equal(c.data.size,2);
});
test("scheduled handler surfaces acquisition failure and exposes no HTTP data",async()=>{
 await assert.rejects(worker.scheduled({}, {}),/binding missing/);
 assert.equal(worker.fetch().status,404);
});
