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
    for (const [bank,crop] of [[0,0],[2,0],[0,2],[2,2],[0,8],[5,0],[-2,4],[-4,6],[-5,8]]) {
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
  for (const back of [15,30,45,80]) for (const bank of [-5,-2,0,1,2,4]) {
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

test("a lower field places the highest plants at the edge, not at the deepest point",()=>{
  const p={...base,bank:-2,crop:4};
  const r=sight.compare(p);
  assert.equal(r.combined.cropBase,-1.2);
  assert.equal(r.combined.cropTop,2.8);
  assert.ok(Math.abs(r.combined.margin-.7)<1e-8);
  assert.equal(r.crop.status,"intercepted");
  assert.equal(r.combined.status,"clear");
  assert.equal(r.combined.contactFt,null);
  assert.equal(r.terrain.peak,0);
  assert.equal(r.seasonal,false);
  assert.equal(sight.compare({...p,edge:10}).combined.status,"intercepted");
  assert.equal(sight.compare({...p,edge:42,crop:8}).combined.inField,false);
  assert.equal(sight.compare({...p,edge:42,crop:8}).combined.contactFt,630);
});

test("two crop edges can block the view across a lower, clear middle",()=>{
  const p={...base,bank:-4,crop:6};
  const r=sight.compare(p);
  assert.ok(r.combined.soil+p.crop<sight.eye);
  assert.equal(r.combined.status,"intercepted");
  assert.equal(r.combined.cropTop,3.6);
  assert.equal(r.combined.contactFt,90);
  const {hits,spans}=sight.profile(p,610);
  assert.ok(spans.some(s=>s.za<0));
  assert.equal(hits.length,2);
  assert.ok(hits[0].right<hits[1].left);
  assert.ok(Math.abs(hits[0].left-30/610)<1e-10);
  assert.ok(Math.abs(hits[1].right-(1-30/45))<1e-10);
  assert.equal(sight.profile(p,90).hits.length,1);
  assert.equal(sight.profile(p,89.99).hits.length,0);
  const tangent=sight.compare({...p,bank:-2,crop:4.7});
  assert.equal(tangent.combined.status,"grazes");
  assert.equal(tangent.seasonal,null);
});

test("signed surface, plotted contact segments and visibility agree across slider limits",()=>{
  for (const bank of [-5,-2,-.25,0,.25,2,3.5,5])
    for(const crop of [0,2,3.5,4,6,10])
      for(const edge of [10,12,30,42,75])
        for(const back of [10,30,45,100])
          for(const speed of [35,45,55,65]){
            const p={mode:"synthetic",bank,crop,edge,back,speed};
            const {combined:r,targetFt:T}=sight.compare(p);
            const {spans,hits,touch}=sight.profile(p,T);
            assert.equal(r.status==="clear",hits.length===0);
            assert.equal(r.status==="clear",r.contactFt===null||r.contactFt>T+1e-9);
            const peak=Math.max(touch===null?0:r.cropTop,...spans.map(s=>Math.max(s.za,s.zb)+s.extra));
            assert.ok(Math.abs(peak-r.peak)<1e-8);
            assert.ok(hits.every(s=>0<=s.left && s.left<=s.right && s.right<=1));
          }
});

test("offline sliders, number entry, examples, speed, calendar and reset stay in sync",()=>{
  const element = (textContent="") => ({
    textContent,validity:{valid:true},addEventListener(event,fn){this[event]=fn},
    setAttribute(k,v){this[k]=v}
  });
  const buttons=[35,45,55,65].map(n=>({...element(),dataset:{speed:String(n)}}));
  const levels=[-2,0,2].map(n=>({...element(),dataset:{level:String(n)}}));
  const fields=Object.fromEntries([...page.matchAll(/ id="([\w-]+)"/g)].map(m=>[m[1],element()]));
  fields.windows.textContent=page.split('<script id="windows" type="application/json">')[1].split("</script>")[0];
  for(const [input] of page.matchAll(/<input [^>]*>/g)){
    const attrs=Object.fromEntries([...input.matchAll(/([\w-]+)="([^"]+)"/g)].map(a=>[a[1],a[2]]));
    Object.assign(fields[attrs.id],attrs);
    assert.ok(fields[attrs["aria-describedby"]]);
  }
  fields.year.value="2024";
  assert.equal(fields.bank.min,"-5");
  assert.equal(fields.bank.max,"5");
  const document={getElementById:id=>fields[id],querySelectorAll:q=>q==="[data-speed]"?buttons:levels};
  const screen=page.split("<script>")[1].split("</script>")[0];
  const win=element();
  vm.runInNewContext(solver+"\n"+screen,{document,window:win});
  assert.match(fields.status.textContent,/together block/);
  assert.match(fields.metrics.innerHTML,/148 ft/);
  assert.match(fields.period.textContent,/64–76/);
  fields.year.value="2025";
  fields.year.change();
  assert.match(fields.period.textContent,/64–125/);
  buttons[3].click();
  assert.match(fields.range.textContent,/720 ft/);
  fields.flatDemo.click();
  assert.match(fields.status.textContent,/crop blocks/);
  fields.lowDemo.click();
  assert.match(fields.status.textContent,/can see/);
  assert.match(fields.math.innerHTML,/−1.2 ft/);
  assert.match(fields.profileNote.textContent,/partway down/);
  assert.match(fields.period.textContent,/^0 additional/);
  assert.equal(fields.bankValue.value,-2);
  assert.equal(fields.cropValue.value,4);
  levels[2].click();
  assert.equal(fields.bank.value,2);
  assert.equal(fields.crop.value,4);
  fields.bankValue.value="-4";
  fields.bankValue.input();
  assert.equal(fields.bank.value,"-4");
  fields.bankValue.value="-7";
  fields.bankValue.change();
  assert.equal(fields.bank.value,-5);
  for (const key of ["bank","crop","edge","back"]) {
    fields[key].value=({bank:0,crop:0,edge:75,back:10})[key];
    fields[key].input();
    assert.equal(fields[key+"Value"].value,fields[key].value);
    for (const name of ["profile","plan"]) assert.doesNotMatch(fields[name].innerHTML,/NaN|Infinity|undefined/);
  }
  fields.profile.clientWidth=285;
  win.resize();
  assert.match(fields.profile.viewBox,/285/);
  fields.reset.click();
  assert.match(fields.period.textContent,/64–76/);
  assert.match(fields.range.textContent,/610 ft/);
  assert.equal(fields.bankValue.value,2);
});
