import assert from 'node:assert/strict';import {photoLocations,observationLocations,groupObservationPins} from '../photo-map.mjs';
import {readFileSync} from 'node:fs';
const road={properties:{NGSEGID:'test'},geometry:{type:'LineString',coordinates:[[-100,37],[-100,37.01],[-100,37.02]]}};
const r={id:'1',segment_id:'ng911:test',has_approved_photo:true,observed_on:'2026-12-05',position:'north'};
const groups=photoLocations([r,{...r,id:'2'},{...r,id:'3',has_approved_photo:false}],[road]);assert.equal(groups.length,1);assert.equal(groups[0].records.length,2);assert.equal(groups[0].approximate,true);assert(Math.abs(groups[0].lat-37.01)<1e-8);
const exact=photoLocations([{...r,position:'37.005000, -100.000000 (Photo GPS)'}],[road])[0];assert.equal(exact.approximate,false);assert.equal(exact.lat,37.005);
assert.equal(photoLocations([{...r,position:'38.000000, -100.000000 (Photo GPS)'}],[road])[0].approximate,true);
assert.equal(photoLocations([{...r,segment_id:'ng911:missing'}],[road]).length,0);
assert.equal(photoLocations([{...r,position:'37.005,-100 (Private GPS)'}],[road])[0].approximate,true);
console.log('PASS: approved-only markers, midpoint fallback, grouping, reviewed GPS and out-of-range denial');

const dates=[{...r,id:'older',observed_on:'2026-11-01'},{...r,id:'today',observed_on:'2026-12-05'},{...r,id:'later',observed_on:'2026-12-06'}];
assert.deepEqual(photoLocations(dates,[road],{from:'2026-12-05',to:'2026-12-05'})[0].records.map(x=>x.id),['today']);
assert.equal(photoLocations(dates,[road],{from:'2026-12-01'})[0].records.length,2);
assert.equal(photoLocations(dates,[road],{to:'2026-11-01'})[0].records.length,1);
assert.equal(photoLocations(dates,[road],{from:'2027-01-01'}).length,0);
console.log('PASS: inclusive photo observation date filters and filtered group counts');

// Pin every published item, even where photo evidence was not approved.
// Neither descriptive text nor out-of-area numbers establish a precise pin.
const text={...r,id:"text",has_approved_photo:false,position:"37.005000, -100.000000 (Current location)"};
const photo={...r,id:"photo",observed_on:"2026-12-03",position:"37.005000, -100.000000 (Photo GPS)"};
const crossing={properties:{NGSEGID:"cross"},geometry:{type:"MultiLineString",coordinates:[
 [[-100.001,37.005],[-100,37.005]],[[-100,37.005],[-99.995,37.005]]
]}};
const other={...text,id:"other",observed_on:"2026-12-04",segment_id:"ng911:cross",position:"37.005000, -100.000000 (Manual pin)"};
const midpoint={...text,id:"midpoint",observed_on:"2026-12-02",position:"North of the bridge"};
const inventory=[road,crossing],records=[photo,text,midpoint,other];
const {points,unplaced}=observationLocations(records,inventory);
assert.equal(unplaced,0);
assert.deepEqual(points.map(p=>p.record.id),["text","other","photo","midpoint"]);
assert.deepEqual(points.map(p=>p.source),["Current location","Manual pin","Photo GPS","Road segment midpoint"]);
assert.equal(points[0].road,road);assert.equal(points[1].road,crossing);
assert.equal(points[0].lat,37.005);assert.equal(points[0].approximate,false);
assert.equal(points[3].approximate,true);assert(Math.abs(points[3].lat-37.01)<1e-8);
for(const position of ["37.005, -100 (Private GPS)","37.005, -100 (Manual pin) near bridge",
 "0, 0 (Current location)","37.5, -100 (Manual pin)",""]){
 const [p]=observationLocations([{...text,position}],inventory).points;
 assert.equal(p.approximate,true);
}
const malformed=observationLocations([{...text,segment_id:"ng911:unknown"}],inventory);
assert.equal(malformed.unplaced,1);assert.equal(malformed.points.length,0);
const zeroLength={...road,geometry:{type:"LineString",coordinates:[[-100,37],[-100,37]]}};
assert.equal(observationLocations([midpoint],[zeroLength]).unplaced,1);
console.log("PASS: all published observations, trusted position formats and explicit midpoint fallback");

// A rounded road projection is distinct from both the midpoint fallback
// and a measured point. Later photo approval must not collapse these pins.
const rounded={...text,id:"auto",source:"Anonymous community observation · automated review",position:"37.006, -100.000 (Approximate road pin)"};
const [pin]=observationLocations([rounded],inventory).points;
assert.equal(pin.source,"Approximate road pin");assert.equal(pin.approximate,true);
assert.equal(pin.lat,37.006);assert.equal(pin.lon,-100);
const photoPins=photoLocations([r,{...rounded,has_approved_photo:true},
 {...photo,position:"37.006000, -100.000000 (Manual pin)"}],inventory);
assert.equal(photoPins.length,3);
for(const position of ["37.006000, -100.000000 (Approximate road pin)","37.006, -100.000 (Approximate road pin) note",
 "37.500, -100.000 (Approximate road pin)","37.006, -100.010 (Approximate road pin)"]){
 const [fallback]=observationLocations([{...rounded,position}],inventory).points;
 assert.equal(fallback.source,"Road segment midpoint");assert.equal(fallback.approximate,true);
}
console.log("PASS: rounded public road pins remain approximate with and without an approved photo");

const filtered=opts=>observationLocations(records,inventory,opts).points.map(p=>p.record.id);
assert.deepEqual(filtered({withPhotos:false}),["text","other","midpoint"]);
assert.deepEqual(filtered({withoutPhotos:false}),["photo"]);
assert.deepEqual(filtered({withPhotos:false,withoutPhotos:false}),[]);
assert.deepEqual(filtered({from:"2026-12-03",to:"2026-12-04"}),["other","photo"]);
assert.deepEqual(filtered({from:"2026-12-04",to:"2026-12-03"}),[]);
const project=scale=>p=>({x:scale*p.lon,y:scale*p.lat});
const overview=groupObservationPins(points,project(3000));
assert.deepEqual(overview.map(items=>items.length),[4]);
const zoom=groupObservationPins(points,project(50000));
assert.deepEqual(zoom.map(items=>items.map(p=>p.record.id)),[["text","other","photo"],["midpoint"]]);
assert.equal(zoom[0][1].road,crossing);
assert.deepEqual(groupObservationPins([{x:43,y:43},{x:44,y:44},{x:87,y:43}],p=>p).map(group=>group.length),[2,1]);
console.log("PASS: mixed and coincident observations, inclusive dates, separate toggles and zoom regrouping");

// Every registered section must provide at least a labeled midpoint.
const roads=JSON.parse(readFileSync("data/gray-roads.geojson","utf8")).features;
const onePerRoad=roads.map((r,index)=>({...midpoint,id:String(index),segment_id:"ng911:"+r.properties.NGSEGID.trim()}));
const all=observationLocations(onePerRoad,roads);
assert.equal(all.unplaced,0);
assert.equal(all.points.length,roads.length);
assert(all.points.every(p=>p.approximate&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)));
const grouped=groupObservationPins(all.points,project(1000));
assert.equal(new Set(grouped.flat().map(p=>p.record.id)).size,roads.length);
console.log("PASS: no dropped observations across "+roads.length+" road sections");
