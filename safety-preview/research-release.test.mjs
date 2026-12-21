import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {projectResearchRelease as project} from "./research-release.mjs";

const sha = text => createHash("sha256").update(text,"utf8").digest("hex");
const base = () => ({asOf:"2025-12-01",checkedAt:"2025-12-01T12:00:00.000Z",
  total:2,missing:0,outside:0,crashes:[
    {year:2025,severity:"damage",lat:37.7,lng:-100.5},
    {year:2025,severity:"damage",lat:37.7,lng:-100.5}]});
const extended = () => ({...base(),highways:{
  checkedAt:"2025-12-01T12:00:00.000Z",state:[0],flagged:[],undated:[],
  projects:[{id:"KA-1234-01",route:"US-50",title:"Synthetic",limits:"Synthetic",
    start:"2025-06-01",end:null,basis:"actual",
    paths:[[[-100.5,37.7],[-100.49,37.7]]],during:null,prior:null}],
  study:{calendar:[[0,6,null]],lines:{}}
}});

test("both explicit release shapes project identically without highway details",()=>{
  const a=project(JSON.stringify(base())), b=project(JSON.stringify(extended()));
  assert.deepEqual(a.release,b.release);
  assert.equal(a.source.crashInputSHA256,b.source.crashInputSHA256);
  assert.notEqual(a.source.releaseSHA256,b.source.releaseSHA256);
  assert.equal(a.release.crashes.length,2);
  assert.deepEqual(Object.keys(b.release).sort(),["asOf","checkedAt","crashes","missing","outside","total"]);
  assert.deepEqual(Object.keys(b.release.crashes[0]).sort(),["lat","lng","severity","year"]);
  assert.doesNotMatch(JSON.stringify(b),/"(?:highways|calendar|projects|state)":/);
});

test("raw bytes and canonical crash inputs have distinct provenance",()=>{
  const r=base(), raw=JSON.stringify(r,null,2)+"\n", a=project(raw);
  assert.equal(a.source.releaseSHA256,sha(raw));
  assert.notEqual(a.source.releaseSHA256,project(JSON.stringify(r)).source.releaseSHA256);
  const b=project(JSON.stringify({...r,checkedAt:"2025-12-01T13:00:00.000Z",
    crashes:r.crashes.map(({year,severity,lat,lng})=>({lng,lat,severity,year}))}));
  assert.equal(a.source.crashInputSHA256,b.source.crashInputSHA256);
  for (const mutate of [r=>r.crashes[0].severity="other",
    r=>{r.total++;r.missing++},r=>{r.asOf="2025-12-02";r.checkedAt="2025-12-02T12:00:00.000Z"},
    r=>{r.total--;r.crashes.pop()}]){
    const next=base();mutate(next);
    assert.notEqual(project(JSON.stringify(next)).source.crashInputSHA256,a.source.crashInputSHA256);
  }
});

test("unknown/private fields, invalid timestamps, totals and precision reject",()=>{
  for (const mutate of [r=>r.driver={},r=>r.crashes[0].REPORT_IMAGE_LINK="private",
    r=>r.crashes[0].lat=37.70001,r=>r.checkedAt="bad",r=>r.total++,
    r=>r.highways=null,r=>r.highways.secret="private",
    r=>r.highways.study.calendar[0].push("private"),
    r=>r.highways.study.calendar[0][1]=13,r=>r.highways.projects[0].secret="private"]){
    const r=extended();mutate(r);
    assert.throws(()=>project(JSON.stringify(r)));
  }
  for(const raw of ["null","[]","{}","bad"])assert.throws(()=>project(raw));
});

test("current checked-in public release passes; legacy projection of same input matches",()=>{
  const raw=readFileSync(new URL("release.json",import.meta.url),"utf8");
  const current=project(raw), r=JSON.parse(raw);
  delete r.highways;
  const legacy=project(JSON.stringify(r));
  assert.deepEqual(current.release,legacy.release);
  assert.equal(current.source.crashInputSHA256,legacy.source.crashInputSHA256);
  assert.equal(current.source.releaseSHA256,sha(raw));
});
