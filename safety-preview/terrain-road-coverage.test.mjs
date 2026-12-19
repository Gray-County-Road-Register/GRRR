import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {clip,candidateIntervals,buildPlan} from "./terrain-road-coverage.mjs";
const tile=(sourceId,bounds)=>({sourceId,bounds,sizeInBytes:100});
test("overlap, gaps and corner contact are distinct",()=>{
 const p=[tile("a",[0,-1,4,1]),tile("b",[3,-1,6,1]),tile("c",[8,-1,10,1]),tile("touch",[10,0,11,1])];
 const {intervals,touches}=candidateIntervals([0,0],[10,0],p);
 assert.deepEqual(intervals.map(x=>[x.start,x.end,x.sourceIds]),[[0,.3,["a"]],[.3,.4,["a","b"]],[.4,.6,["b"]],[.6,.8,[]],[.8,1,["c"]]]);
 assert.deepEqual(touches,[{t:1,sourceId:"touch"}]);
});
test("reverse path preserves coverage and direction",()=>{
 const p=[tile("a",[0,-1,4,1]),tile("b",[6,-1,10,1])];
 const a=candidateIntervals([0,0],[10,0],p).intervals;
 const b=candidateIntervals([10,0],[0,0],p).intervals;
 assert.deepEqual(a.map(x=>x.sourceIds),b.reverse().map(x=>x.sourceIds));
 assert.equal(clip([0,0],[0,10],[1,0,2,10]),null);
 assert.deepEqual(clip([0,0],[0,10],[-1,2,1,8]),[.2,.8]);
});
const catalog=products=>({countyFips:"20069",catalogStatus:"candidate-inventory-only",total:products.length,products,queryBbox:[-102,36,-98,40]});
const roads=JSON.parse(readFileSync(new URL("../data/gray-roads.geojson",import.meta.url)));
test("all registry road IDs and vertex directions survive candidate discovery",()=>{
 const p=buildPlan(roads,catalog([tile("whole",[-102,36,-98,40])]));
 assert.equal(p.summary.roads,roads.features.length);
 assert.equal(p.summary.piecesWithGap,0);
 assert.equal(p.summary.roadsOutsideQuery,0);
 assert.equal(p.summary.roadCandidateProducts,1);
 assert.equal(p.rasterCoverageVerified,false);
 assert.equal(p.profileExtractionAuthorized,false);
 assert.deepEqual(p.segments[0].pieces[0].startLonLat,roads.features[0].geometry.coordinates[0]);
 const missing=buildPlan(roads,catalog([]));
 assert.equal(missing.summary.roadsWithGap,roads.features.length);
});
test("malformed identities, boxes and repeated road vertices fail closed",()=>{
 assert.throws(()=>buildPlan(roads,catalog([tile("x",[0,0,1,1]),tile("x",[1,1,2,2])])));
 assert.throws(()=>clip([0,0],[0,0],[-1,-1,1,1]));
 assert.throws(()=>buildPlan(roads,{...catalog([]),total:1}));
});
