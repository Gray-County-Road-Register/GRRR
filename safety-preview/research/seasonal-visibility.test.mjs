import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {sweep} from "./directional.mjs";
const read = name => readFileSync(new URL(name,import.meta.url),"utf8");
const page = read("seasonal-visibility.html");
const solver = page.split('<script id="model">')[1].split("</script>")[0];
const sight = vm.runInNewContext(solver+"\nsight");
const kernel = await import(process.env.WP2_DIR ?
  pathToFileURL(resolve(process.env.WP2_DIR,"safety-preview/sight-screening.mjs")).href :
  new URL("../sight-screening.mjs",import.meta.url).href);
const base = {mode:"synthetic",speed:55,back:45,edge:30,bank:2,crop:2};

test("same geometry can require both factors for interception",()=>{
  const r = sight.compare(base);
  assert.equal(r.terrain.status,"clear");
  assert.equal(r.crop.status,"clear");
  assert.equal(r.combined.status,"intercepted");
  assert.ok(Math.abs(r.combined.contactFt-147.857142857)<1e-6);
  assert.equal(r.fieldClearance,null);
  assert.equal(sight.compare({...base,crop:8}).combined.contactFt,90);
  assert.equal(sight.compare({...base,edge:45,crop:8}).combined.contactFt,null);
  assert.equal(sight.compare({...base,crop:0}).seasonal,false);
  assert.equal(sight.compare({...base,bank:5}).seasonal,false);
});

test("grazing, missing bounds and real observations fail closed",()=>{
  const r=sight.compare({...base,crop:3.5,bank:0});
  assert.equal(r.combined.status,"grazes");
  assert.equal(sight.proxyDays(r,{minDays:4,maxDays:6}),null);
  assert.equal(sight.proxyDays(sight.compare(base),null),null);
  assert.throws(()=>sight.proxyDays(sight.compare(base),{minDays:90,maxDays:60}));
  for (const p of [{bank:NaN},{edge:0},{back:null},{crop:-1},{speed:40},{mode:"field"}])
    assert.throws(()=>sight.compare({...base,...p}));
});

test("district windows in offline display match source-checked bounds",()=>{
  const frozen=JSON.parse(read("district-late-reference.json")).bounds;
  const data=JSON.parse(page.split('<script id="windows" type="application/json">')[1].split("</script>")[0]);
  assert.deepEqual(data,frozen);
  for (const b of data) {
    assert.deepEqual([...sight.proxyDays(sight.compare(base),b)],[b.minDays,b.maxDays]);
    assert.deepEqual([...sight.proxyDays(sight.compare({...base,crop:0}),b)],[0,0]);
  }
});

test("exact threshold agrees with directional ground-ray checks at all four reference speeds",()=>{
  const ft=.3048;
  for (const speedMph of [35,45,55,65]) {
    for (const [bank,crop] of [[0,0],[2,0],[0,2],[2,2],[0,8],[5,0]]) {
      const p = {...base,speed:speedMph,bank,crop};
      const r=sight.compare(p);
      const sampled=sweep({kind:"ISD",scenario:"synthetic",approach:"south",direction:"right",
        speedMph,targetPath:[[0,0],[300,0]],observerPath:[[0,0],[0,-100]],setbackM:p.back*ft,
        gridPerGround:1,eyeHeightM:3.5*ft,targetHeightM:3.5*ft,targetStepM:2*ft,maxGapM:.08,
        toleranceM:0,endpointZ:()=>0,surfaceAt:([x,y])=>{
          const d=Math.min(x,-y)/ft;
          const z=bank*Math.max(0,Math.min(1,(d-12)/30))*ft;
          const h=d>=p.edge ? crop*ft : 0;
          return {terrain:{low:z,high:z},height:{low:h,high:h}};
        }},kernel);
      assert.equal(sampled.requestedFt,r.targetFt);
      assert.equal(sampled.rows.at(-1).status,
        r.combined.status==="clear" ? "screened-clear" : "blocked");
      assert.ok(Math.abs(sampled.sampledClearPrefixM/ft-r.combined.throughFt)<=3);
    }
  }
});

test("loss point moves monotonically and grazing cannot be silently clear",()=>{
  for (const back of [15,30,45,80]) for (const bank of [0,1,2,4]) {
    let last=Infinity;
    for (const crop of [0,.5,1,2,3.5,4,8]) {
      const p={...base,back,bank,crop};
      const d=sight.compare(p).combined.contactFt??Infinity;
      assert.ok(d<=last);
      if (Number.isFinite(d)) {
        assert.equal(sight.ray(p,d-.01).status,"clear");
        assert.notEqual(sight.ray(p,d+.01).status,"clear");
      }
      last=d;
    }
  }
});

test("offline controls update the profile, scenario and calendar, then reset",()=>{
  const element = (textContent="") => ({
    textContent,addEventListener(event,fn){this[event]=fn},setAttribute(k,v){this[k]=v}
  });
  const buttons=[35,45,55,65].map(n=>element(String(n)));
  const fields=Object.fromEntries([...page.matchAll(/ id="([\w-]+)"/g)].map(m=>[m[1],element()]));
  fields.windows.textContent=page.split('<script id="windows" type="application/json">')[1].split("</script>")[0];
  for(const [,name,value] of page.matchAll(/<input [^>]*id="(\w+)"[^>]*value="([\d.]+)"/g))
    fields[name].value=value;
  fields.year.value="2024";
  const document={getElementById:id=>fields[id],querySelectorAll:()=>buttons};
  const screen=page.split("<script>")[1].split("</script>")[0];
  vm.runInNewContext(solver+"\n"+screen,{document});
  assert.match(fields.status.textContent,/Only the combination/);
  assert.match(fields.metrics.innerHTML,/148 ft/);
  assert.match(fields.period.textContent,/64–76/);
  fields.year.value="2025";
  fields.year.change();
  assert.match(fields.period.textContent,/64–125/);
  buttons[3].click();
  assert.match(fields.range.textContent,/720 ft/);
  for (const key of ["bank","crop","edge","back"]) {
    fields[key].value=({bank:0,crop:0,edge:75,back:10})[key];
    fields[key].input();
    assert.doesNotMatch(fields.profile.innerHTML,/NaN|Infinity/);
  }
  assert.match(fields.status.textContent,/visible/);
  assert.match(fields.period.textContent,/^0 additional/);
  fields.reset.click();
  assert.match(fields.period.textContent,/64–76/);
  assert.match(fields.range.textContent,/610 ft/);
});
