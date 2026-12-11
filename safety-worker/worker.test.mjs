import test from "node:test";
import assert from "node:assert/strict";
import {acquire,deriveIntersections,collect,ROAD_LAYER,ROAD_ITEM,CRASH_LAYER} from "./worker.mjs";
const p=[-100.4,37.8];
const feature=(id,properties,geometry)=>({type:"Feature",properties:{OBJECTID:id,...properties},geometry});
const road=(id,xy,extra={})=>feature(id,{NGSEGID:"r"+id,COUNTY_L:"GRAY",COUNTY_R:"GRAY",...extra},{type:"LineString",coordinates:[p,xy]});
const roads=[road(1,[-100.41,37.8]),road(2,[-100.39,37.8]),road(3,[-100.4,37.81])];
const crashes=Array.from({length:38},(_,i)=>feature(i+1,{ACCIDENT_KEY:"crash"+i,ACC_COUNTY:"GRAY",ACC_YEAR:String(2016+i%5),ACC_SEVERITY:"INJURY",MOST_SERIOUS_INJURY:"D",STATE_SYSTEM_IND:"N"},i<34?{type:"Point",coordinates:p}:null));
const mock=({duplicate=false,changed=false,badCounty=false}={})=>{
 let reads=0;
 return async (url,q)=>{
  if(url.includes("/sharing/"))return {id:ROAD_ITEM,access:"public",url:ROAD_LAYER};
  const r=url.startsWith(ROAD_LAYER), rows=r?roads:crashes;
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
const bucket=()=>{
 const data=new Map([["latest.json",JSON.stringify({counts:{roads:3,crashes:38,crashesGeoreferenced:34}})]]);
 return {data,async get(k){return data.has(k)?{json:async()=>JSON.parse(data.get(k))}:null;},async put(k,v){data.set(k,v);}};
};
test("snapshot publishes manifest only after all validated objects exist",async()=>{
 const b=bucket();
 const m=await collect({SAFETY_ARCHIVE:b},{get:mock(),now:new Date("2026-12-10T00:00:00Z"),runId:"test"});
 assert.deepEqual(m.counts,{roads:3,crashes:38,intersections:1,crashesGeoreferenced:34});
 assert.deepEqual(JSON.parse(b.data.get("latest.json")),m);
 for(const f of Object.values(m.files)){assert.ok(b.data.has(f.key));assert.match(f.sha256,/^[0-9a-f]{64}$/);}
});
test("failed acquisition leaves previous accepted pointer unchanged",async()=>{
 const b=bucket(), before=b.data.get("latest.json");
 await assert.rejects(collect({SAFETY_ARCHIVE:b},{get:mock({badCounty:true})}));
 assert.equal(b.data.get("latest.json"),before);
 assert.equal(b.data.size,1);
});
