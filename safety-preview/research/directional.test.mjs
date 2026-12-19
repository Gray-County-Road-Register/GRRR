import test from "node:test";
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {station, combineSurface, sweep} from "./directional.mjs";

const kernel = await import(process.env.WP2_DIR ?
  pathToFileURL(resolve(process.env.WP2_DIR,"safety-preview/sight-screening.mjs")).href :
  new URL("../sight-screening.mjs",import.meta.url).href);

const z = (low=0,high=low) => ({low,high});
const flat = () => ({terrain:z(),height:z()});
const config = {kind:"SSD",scenario:"synthetic",approach:"south",direction:"forward",
  speedMph:55, targetPath:[[0,0],[300,0]], setbackM:0, gridPerGround:1,
  eyeHeightM:1.1,targetHeightM:1.1,targetStepM:10,maxGapM:1,toleranceM:.05,
  endpointZ:()=>0, surfaceAt:flat};
const run = overrides => sweep({...config,...overrides},kernel);

test("separate stopping and departure paths for four reference speeds", () => {
  for (const [speedMph,ssd,isd] of [[35,250,390],[45,360,500],[55,495,610],[65,645,720]]) {
    const a = run({speedMph});
    const b = run({kind:"ISD",direction:"left",speedMph,
      observerPath:[[0,0],[0,-20]],setbackM:5});
    assert.equal(a.requestedFt,ssd);
    assert.equal(b.requestedFt,isd);
    assert.equal(a.sampledClearPrefixM,a.requiredM);
    assert.equal(b.sampledClearPrefixM,b.requiredM);
    assert.ok(b.rows[0].chordM>b.rows[0].stationM);
    assert.equal(b.continuousSightVerified,false);
  }
});

test("ground scale is explicit, short paths and coincident rays do not extend visibility",()=>{
  assert.deepEqual(station([[1,1],[1,1],[1,6],[6,6]],8,.999),[3.992,6]);
  assert.throws(()=>station([[0,0],[1,1]],1,0));
  assert.equal(run({targetPath:[[0,0],[22,0]]}).sampledClearPrefixM,20);
  assert.equal(run({targetPath:[[0,0],[5,0],[0,0],[300,0]]}).rows[0].status,"indeterminate");
});

test("curved lane station differs from chord and a later clear target cannot bridge a gap",()=>{
  const r = run({targetPath:[[0,0],[10,0],[10,200]],
    surfaceAt:([x,y])=>y===0 && x>4 && x<7 ? {terrain:z(2),height:z()} : flat()});
  assert.equal(r.rows[0].status,"blocked");
  assert.equal(r.rows[1].status,"screened-clear");
  assert.ok(r.rows[1].chordM < r.rows[1].stationM);
  assert.equal(r.sampledClearPrefixM,0);
});

test("opposite directions see distinct bounded crop scenarios",()=>{
  const isd = {kind:"ISD",observerPath:[[0,0],[0,-20]],setbackM:5,
    surfaceAt:([x])=>({terrain:z(),height:x>5 ? z(2) : z()})};
  assert.equal(run({...isd,direction:"right"}).rows[0].status,"blocked");
  assert.equal(run({...isd,direction:"left",targetPath:[[0,0],[-300,0]]}).rows[0].status,"screened-clear");
  assert.equal(run({surfaceAt:()=>({terrain:z(),height:z(.2,2.5)})}).rows[0].status,"indeterminate");
});

test("missing height, missing terrain, unknown endpoint, bad bounds and field gates",()=>{
  for (const surfaceAt of [()=>null,()=>({height:z()}),()=>({terrain:z()})]) {
    assert.equal(run({surfaceAt}).rows[0].status,"indeterminate");
  }
  assert.equal(run({endpointZ:()=>null}).sampledClearPrefixM,0);
  assert.throws(()=>combineSurface(z(),z(-1,2)));
  assert.equal(run({scenario:"field"}).sampledClearPrefixM,null);
});
