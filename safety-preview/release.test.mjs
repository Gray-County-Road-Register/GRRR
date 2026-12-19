import "./terrain-map.test.mjs";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {runInNewContext} from "node:vm";
import {summary,validateHighways,addCorridor} from "./highways.mjs";
import {validate} from "./refresh.mjs";
const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const source = JSON.parse(read("release.json"));
const page = read("../safety/index.html");
const data = JSON.parse(page.split('id="snapshot">')[1].split("</script>")[0]);

test("published records contain only approved display fields and derived matches", () => {
  assert.deepEqual(data.observations, []);
  assert.equal(data.asOf, source.asOf);
  validate(source,source,source.asOf);
  assert.equal(data.crashes.length, source.crashes.length);
  for (const key of ["total","outside","missing"]) assert.equal(data[key], source[key]);
  assert.equal(data.junctions.length, 955);
  assert.equal(data.total, data.crashes.length + data.missing + data.outside);
  assert.deepEqual(data.crashes.map(({road,segment,distance,...row}) => {
    assert.deepEqual(Object.keys(row).sort(), ["lat","lng","severity","year"]);
    for (const n of [row.lat,row.lng]) assert.equal(n, Number(n.toFixed(3)));
    return row;
  }), source.crashes);
  assert.match(page, /connect-src 'none'/);
  assert.doesNotMatch(page, /Local preview|GRRR_CONFIG|supabase\.co|r2\.cloudflarestorage/i);
});

test("the registry and safety map publish the same validated highway counts",()=>{
  validateHighways(source);
  const release = structuredClone(source);
  addCorridor(release,JSON.parse(read("../data/gray-roads.geojson")));
  assert.deepEqual(release.highways,data.highways);
  assert.deepEqual(JSON.parse(read("../safety/highways.json")),summary(data.highways));
  for (const control of ["highway-layer","highway-project","highway-show","highway-counts"])
    assert.ok(page.includes('id="'+control+'"'));
  assert.match(read("../app.js"), /safety\/highways\.json/);
});

test("registry and safety map agree by public segment ID", () => {
  const roads = JSON.parse(read("../data/gray-roads.geojson")).features;
  assert.deepEqual(data.roads.map(r=>r.geometry), roads.map(r=>r.geometry));
  const expected = {};
  for (const {year,severity,distance,segment} of data.crashes) {
    if (segment === null) continue;
    assert.ok(distance <= 100);
    const key = "ng911:" + roads[segment].properties.NGSEGID.trim();
    (expected[key] ??= []).push([year,severity,distance]);
  }
  const {coverage,asOf,...records} = JSON.parse(read("../safety/by-road.json"));
  assert.equal(asOf,source.asOf);
  const years = data.crashes.map(c=>c.year);
  assert.ok(coverage.startsWith(Math.min(...years)+"–"+Math.max(...years)));
  assert.deepEqual(records, expected);
});

test("registry header links to Road Safety and Simulator, with navigation between them", () => {
  const simulator = read("../safety/simulator/index.html");
  const menu = read("../index.html").match(/<header\b[^>]*>[\s\S]*?<nav\b[^>]*aria-label="Main"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(menu, "Registry header must include main navigation");
  const links = [...menu.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    .map(([,href,body])=>[href,body.replace(/<[^>]+>/g,"").trim()]);
  assert.deepEqual(links.filter(([href])=>href.startsWith("safety/")), [
    ["safety/", "Road Safety"], ["safety/simulator/", "Simulator"]
  ]);
  assert.match(page, /id="simulator-link" href="simulator\/"/);
  assert.match(simulator, /href="\.\.\/"[^>]*aria-label="Back to the GRRR road safety map"/);
  assert.match(simulator, /Hypothetical corner/);
  assert.match(simulator, /does not assess a specific intersection/);
  assert.match(simulator, /connect-src 'none'/);
  assert.doesNotMatch(simulator, /<script[^>]+src=|id="snapshot"|GRRR_CONFIG|supabase\.co/i);
});

test("simulator keeps vehicle heights, signed terrain and panel openings independent", () => {
  const simulator = read("../safety/simulator/index.html");
  const solver = simulator.split('<script id="model">')[1].split("</script>")[0];
  const sight = runInNewContext(solver + "\nsight");
  const base = {mode:"synthetic", speed:55, back:45, edge:30, bank:0, crop:4.5};
  const car = sight.compare({...base, driver:3.5, other:7.6});
  assert.equal(car.combined.contactFt, 123);
  assert.equal(car.combined.status, "intercepted");
  assert.equal(sight.compare({...base, driver:7.6, other:3.5}).combined.status, "clear");
  assert.equal(sight.compare({...base, bank:-2, crop:4}).combined.status, "clear");
  assert.equal(sight.compare({...base, bank:2, crop:2}).combined.status, "intercepted");
  const solar = {...base, kind:"solar", crop:15, gap:4};
  assert.equal(sight.compare(solar).combined.status, "clear");
  assert.equal(sight.compare(solar).seasonal, null);
  assert.equal(sight.compare({...solar, gap:0}).combined.status, "intercepted");
  assert.equal(sight.compare({...solar, driver:7.6}).combined.status, "intercepted");
  assert.throws(() => sight.compare({...base, mode:"field"}));
});

test("both perpendicular setbacks bound the same diagonal field in plan and profile", () => {
  const solver = read("../safety/simulator/index.html").split('<script id="model">')[1].split("</script>")[0];
  const sight = runInNewContext(solver + "\nsight");
  const close = (actual, expected) => assert.ok(Math.abs(actual-expected)<1e-8, actual+" vs "+expected);
  const p = {back:45,edge:30,bank:2,crop:2};
  const profile = sight.profile(p,610);
  assert.equal((profile.length*profile.field.enter).toFixed(1),"30.1");
  assert.equal((profile.length*profile.field.leave).toFixed(1),"203.9");
  assert.equal((profile.length*(1-profile.field.leave)).toFixed(1),"407.8");
  const corner = sight.profile({...p,crop:10},90);
  assert.equal(corner.field.enter,corner.field.leave);
  assert.equal(corner.hits.length,1);
  assert.ok(corner.spans.every(s=>!s.extra));
  assert.equal(sight.profile(p,0).field,null);
  assert.equal(sight.profile({...p,edge:42,crop:15},610).field,null);
  for (const station of [45,390,500,610,720]) for (const back of [10,45,75,100]) {
    for (const edge of [10,12,20,30,41,42,75]) for (const bank of [-5,0,2]) {
      const section = sight.profile({back,edge,bank,kind:"solar",gap:4,crop:15},station);
      const {field,length,spans} = section;
      close(length,Math.sqrt(station**2+back**2));
      const occupied = spans.filter(s=>s.extra);
      if (edge*(station+back)>back*station) {
        assert.equal(field,null);
        assert.equal(occupied.length,0);
        continue;
      }
      close(field.enter*station,edge);
      close((1-field.leave)*back,edge);
      if (field.enter===field.leave) continue;
      close(occupied[0].a,field.enter);
      close(occupied.at(-1).b,field.leave);
      const soil = bank*Math.min(1,Math.max(0,(edge-12)/30));
      close(occupied[0].za,soil);
      close(occupied.at(-1).zb,soil);
      for (const s of spans) {
        const u=(s.a+s.b)/2;
        const inside=station*u>=edge && back*(1-u)>=edge;
        assert.equal(s.extra,inside?15:0);
        assert.equal(s.gap,inside?4:0);
      }
    }
  }
});

test("asymmetric setbacks preserve independent entry, exit and first contact", () => {
  const solver=read("../safety/simulator/index.html").split('<script id="model">')[1].split("</script>")[0];
  const sight=runInNewContext(solver+"\nsight");
  const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+" vs "+b);
  for (const edge of [10,30,60,75]) for (const edgeOther of [10,20,40,75]) {
    const p={back:80,edge,edgeOther,bank:0,crop:15};
    const contact=edge/(1-edgeOther/80);
    close(sight.compare({...p,mode:"synthetic",speed:65}).combined.contactFt,contact);
    const touch=sight.profile(p,contact);
    close(touch.field.enter,touch.field.leave);
    assert.equal(sight.profile(p,contact-.01).field,null);
    for(const bank of [-5,2]) {
      const section=sight.profile({...p,bank},720);
      if(!section.field) continue;
      close(section.field.enter*720,edge);
      close((1-section.field.leave)*80,edgeOther);
      const spans=section.spans.filter(s=>s.extra);
      if(!spans.length) continue;
      close(spans[0].a,section.field.enter);
      close(spans.at(-1).b,section.field.leave);
      close(section.result.cropBase,Math.max(...spans.flatMap(s=>[s.za,s.zb])));
    }
  }
  // Changing only E can exclude the field entirely even when C is small.
  assert.equal(sight.profile({back:45,edge:10,edgeOther:45,bank:0,crop:15},610).field,null);
  assert.equal(sight.compare({mode:"synthetic",speed:55,back:45,edge:10,edgeOther:45,bank:0,crop:15}).combined.contactFt,null);
});

function simulatorModel() {
  const html = read("../safety/simulator/index.html");
  return runInNewContext(html.split('<script id="model">')[1].split("</script>")[0]+"\nsight");
}

test("independent clocks, gravel stopping ranges, air brakes and vehicle occupancy",()=>{
  const {approach,encounter}=simulatorModel();
  const car=approach("car",55,300),semi=approach("semi",55,300);
  assert.equal(car.eta.toFixed(2),"3.72");
  assert.equal(encounter(car,car).impact.toFixed(2),"3.61");
  assert.deepEqual([car.short,car.stop,car.long].map(Math.round),[454,539,707]);
  assert.equal(Math.round(semi.stop),579);
  assert.equal(semi.stop-car.stop,approach("bus",55,300).stop-car.stop);
  assert.equal(approach("pickup",0,25).eta,null);
  assert.equal(approach("pickup",0,25).stop,0);
  assert.equal(encounter(car,approach("car",0,25)).impact,null);
  assert.equal(encounter(car,approach("car",35,300)).impact,null);
  // A later arrival can still strike the back of a long vehicle.
  const late=approach("car",55,345);
  assert.equal(encounter(car,late).impact,null);
  assert.ok(encounter(semi,late).impact>0);
  assert.equal(encounter(semi,late).impact,encounter(late,semi).impact);
  assert.equal(approach("car",50,100).braking,4*approach("car",25,100).braking);
  for (const value of [-1,86,NaN]) assert.throws(()=>approach("car",value,300));
});

test("clear mesh, fence debris and dense weeds use the two actual fence crossings",()=>{
  const sight=simulatorModel();
  const p={mode:"synthetic",distance:300,kind:"solar",back:300,edge:100,edgeOther:100,
    bank:0,crop:15,gap:4,fenceX:80,fenceY:70,debris:2,weeds:1.5};
  const scene=sight.profile(p,300);
  assert.equal(scene.result.status,"clear");
  assert.equal(scene.fences.length,2);
  assert.equal(scene.fences[0].u,80/300);
  assert.equal(scene.fences[1].u,1-70/300);
  assert.equal(scene.field.enter,100/300);
  assert.ok(scene.spans.some(s=>s.grass && !s.extra));
  const packed=sight.profile({...p,debris:4},300);
  assert.equal(packed.result.debrisHit,true);
  assert.equal(packed.hits.length,2);
  assert.ok(packed.hits.every(s=>s.left===s.right));
  assert.equal(sight.profile({...p,weeds:4},300).result.weedHit,true);
  assert.equal(sight.profile({...p,weeds:3.5},300).result.status,"grazes");
  assert.equal(sight.compare({...p,debris:6}).terrain.status,"clear");
  const onlyFence=sight.profile({...p,debris:6},115);
  assert.ok(onlyFence.yard && !onlyFence.field && onlyFence.result.debrisHit);
  assert.equal(sight.profile({...p,back:60},300).fences.length,0);
  assert.equal(sight.profile({...p,bank:-2,debris:4,gap:7},300).result.status,"clear");
  for(const extra of [{debris:6.1},{weeds:-1},{fenceX:101},{fenceY:0}])
    assert.throws(()=>sight.compare({...p,...extra}));
  for(const bank of [-3,0,2]) for(const fenceX of [23,80]) for(const fenceY of [20,75])
    for (const driver of [3.5,7.6]) for (const other of [3.5,6.5])
      for (const [weeds,debris] of [[5,0],[0,5],[2,4]]) {
        const input={...p,bank,fenceX,fenceY,driver,other,weeds,debris,crop:0,gap:0};
        const d=sight.compare(input).combined.contactFt;
        if (d===null) continue;
        assert.equal(sight.ray(input,d-.001).status,"clear");
        assert.ok([d,d+.00001].some(x=>sight.ray(input,x).status!=="clear"));
      }
});

function simulatorUI(html) {
  const fields = {};
  for (const m of html.split('<script id="model">')[0].matchAll(/<[^>]*\bid="([\w-]+)"[^>]*>/g)) {
    fields[m[1]] = {value:m[0].match(/ value="([^"]+)"/)?.[1],
      setAttribute(){}, addEventListener(event,fn){this[event]=fn}};
  }
  fields.windows.textContent = html.split('id="windows" type="application/json">')[1].split("</script>")[0];
  fields.year.value = "2024";
  const parts={}, events={}, frames=new Map();
  let clock=0, id=0;
  const document = {getElementById(key){
    if(fields[key]) return fields[key];
    assert.ok(fields.plan.innerHTML.includes('id="'+key+'"'),key);
    return parts[key]??={setAttribute(k,v){this[k]=v}};
  },querySelectorAll:()=>[]};
  const model = html.split('<script id="model">')[1].split("</script>")[0];
  const ui = html.split("<script>")[1].split("</script>")[0];
  runInNewContext(model+"\n"+ui,{document,window:{addEventListener(k,v){events[k]=v}},
    performance:{now:()=>clock},
    requestAnimationFrame(fn){frames.set(++id,fn);return id},
    cancelAnimationFrame(key){frames.delete(key)}
  });
  return {fields,parts,events,pending:()=>frames.size,step(ms){
    assert.equal(frames.size,1);
    const [key,fn]=frames.entries().next().value;
    frames.delete(key);
    clock+=ms;
    fn(clock);
  }};
}

test("both simulator views resolve local textures for each vehicle and surface", () => {
  const html = read("../safety/simulator/index.html");
  const assets = [...html.matchAll(/<image id="(tex-\w+)"[^>]*href="data:image\/(?:jpeg|webp);base64,([^"]+)"/g)];
  const names = new Set(assets.map(m=>m[1]));
  assert.ok(assets.length > 0);
  for (const [,name,data] of assets) {
    const bytes = Buffer.from(data, "base64");
    assert.ok(bytes.length > 100 && (bytes.readUInt16BE(0) === 0xffd8 ||
      bytes.toString("ascii",8,12) === "WEBP"), name);
  }

  const {fields}=simulatorUI(html);
  fields.cropMode.click();
  function checkGraphics() {
    const svg = fields.plan.innerHTML + fields.profile.innerHTML;
    assert.doesNotMatch(svg,/NaN|Infinity|undefined/);
    const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(new Set([...Object.keys(fields),...ids]).size,Object.keys(fields).length+ids.length);
    for (const [,id] of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(id),id);
    for (const [,id] of svg.matchAll(/<use href="#([^"]+)"/g)) assert.ok(names.has(id) || id==='dustStamp' && ids.includes(id),id);
    return svg;
  }
  // Measure the actual dimension lines and the profile rail, including after zoom.
  function dimension(name) {
    const g=fields.plan.innerHTML.split('<g data-setback="'+name+'">')[1].split("</g>")[0];
    const [_,x,y,a,b]=[...g.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g)].at(-1);
    return Math.hypot(a-x,b-y);
  }
  for (const width of [260,680]) {
    fields.profile.clientWidth=fields.plan.clientWidth=width;
    for (const view of [fields.bothView,fields.cornerView]) {
      view.click();
      assert.ok(dimension("vertical")>0);
      assert.ok(Math.abs(dimension("horizontal")-dimension("vertical"))<1e-8);
      assert.match(fields.stations.innerHTML,/30\.1 ft.*203\.9 ft.*611\.7 ft/);
      assert.match(fields.angleNote.textContent,/407\.8 ft/);
      const [_,start,end]=fields.profile.innerHTML.match(/<line x1="([^"]+)" y1="270" x2="([^"]+)" y2="270" stroke="#ffdb86"/);
      assert.ok(Math.abs((start-61)/(width-91)-30/610)<1e-8);
      assert.ok(Math.abs((end-61)/(width-91)-1/3)<1e-8);
      checkGraphics();
    }
    fields.nearView.click();
    assert.match(checkGraphics(),/At 100 ft/);
    fields.fullView.click();
  }
  fields.edge.value="20";
  fields.edgeOther.value="35";
  fields.edge.input();
  assert.ok(Math.abs(dimension("horizontal")/dimension("vertical")-20/35)<1e-8);
  assert.match(fields.planNote.textContent,/C = 20 ft.*E = 35 ft/);
  assert.match(fields.stations.innerHTML,/20\.1 ft.*135\.9 ft/);
  checkGraphics();
  fields.edge.value="42";
  fields.edgeOther.value="42";
  fields.edge.input();
  assert.doesNotMatch(fields.stations.innerHTML,/Enter field|Leave field/);
  assert.doesNotMatch(fields.profile.innerHTML,/tex-leaves|#ffdb86/);
  fields.reset.click();
  fields.cropMode.click();
  for(const vehicle of ["car","suv","pickup","van","bus","semi","tractor","custom"]) {
    fields.driverType.value=vehicle;
    fields.driverType.change();
    assert.ok(checkGraphics().includes("#tex-"+(vehicle==="custom"?"car":vehicle)));
  }
  fields.reset.click();
  fields.cropMode.click();
  assert.match(checkGraphics(),/#tex-leaves/);
  fields.solarMode.click();
  fields.lowDemo.click();
  assert.match(checkGraphics(),/url\(#modules\)/);
  fields.plan.clientWidth=280;
  fields.bare.click();
  assert.match(checkGraphics(),/url\(#tilled\)/);
  assert.doesNotMatch(fields.profile.innerHTML,/#tex-leaves|url\(#modules\)/);
  const slide=(key,value)=>{fields[key].value=String(value);fields[key].input()};
  fields.reset.click();
  fields.cropMode.click();
  assert.equal(fields.settings.hidden,true);
  assert.match(checkGraphics(),/data-layer="mow-zone"/);
  assert.doesNotMatch(fields.plan.innerHTML,/data-layer="inside-row"/);
  fields.advanced.click();
  assert.equal(fields.settings.hidden,false);
  slide("edge",18);slide("edgeOther",25);
  assert.match(fields.mowStatus.textContent,/12 ft on your road and 5 ft on the other/);
  assert.match(checkGraphics(),/data-layer="inside-row"/);
  fields.basic.click();
  assert.equal(fields.settings.hidden,true);
  fields.solarMode.click();
  assert.equal(+fields.edge.value,80);
  assert.equal(+fields.edgeOther.value,80);
  assert.equal(+fields.fenceX.value,80);
  assert.equal(+fields.fenceY.value,80);
  assert.equal(fields.driverStop.textContent,"445 ft");
  assert.equal(fields.driverArrival.textContent,"3.53 s");
  assert.match(fields.impact.textContent,/3\.41 s/);
  assert.equal(fields.mowKey.hidden,true);
  assert.doesNotMatch(fields.plan.innerHTML,/rowHatch/);
  for(const layer of ["fence","weeds","debris"]) assert.match(fields.profile.innerHTML,new RegExp('data-layer="'+layer+'"'));
  slide("driverMph",35);
  assert.match(fields.plan.innerHTML,/35 mph · Stops.*60 mph · 3\.48 s/);
  assert.match(fields.impact.textContent,/No overlap/);
  slide("otherMph",0);
  assert.match(fields.plan.innerHTML,/0 mph · Stopped/);
  assert.equal(fields.otherStop.textContent,"0 ft");
  fields.property.click();
  assert.equal(+fields.edge.value,100);
  fields.roadOnly.click();
  slide("weeds",0);slide("debris",0);
  assert.doesNotMatch(fields.profile.innerHTML,/data-layer="(?:weeds|debris)"/);
  slide("edge",60);
  assert.equal(+fields.fenceX.value,60);
  fields.cropMode.click();
  assert.equal(+fields.edge.value,18);
  assert.equal(+fields.edgeOther.value,25);
  fields.solarMode.click();
  fields.restoreSolar.click();
  assert.equal(+fields.edge.value,80);
  assert.equal(+fields.weeds.value,1.5);
  assert.equal(+fields.debris.value,2);
  slide("back",10);slide("distance",10);
  fields.nearView.click();
  assert.equal(fields.nearView.disabled,true);
  checkGraphics();
  fields.reset.click();
  fields.cropMode.click();
  assert.equal(+fields.driverMph.value,60);
  assert.equal(+fields.otherMph.value,60);
  assert.equal(fields.settings.hidden,true);
});

test("replay stops at physical contact, and separates a close pass from a wider gap",()=>{
  const {approach,positions,replay,encounter}=simulatorModel();
  const a=approach("car",55,300),b=approach("car",55,337);
  const hit=replay(a,a);
  assert.equal(hit.outcome,"collision");
  assert.equal(hit.end,encounter(a,a).impact);
  const {x,y,cx,cy}=positions(a,a,hit.end);
  for (const d of [x,y]) assert.ok(Math.abs(d-9)<1e-8);
  for (const d of [cx,cy]) assert.ok(Math.abs(d-3)<1e-8);
  const miss=replay(a,b);
  assert.equal(miss.outcome,"near");
  assert.equal(miss.separation.toFixed(2),"0.20");
  const mid=positions(a,b,miss.moment);
  assert.ok(mid.y+a.length-a.nose < -b.width/2 && mid.x-b.nose>a.width/2);
  assert.equal(replay(b,a).moment,miss.moment);
  assert.ok(positions(a,b,miss.end).x+b.length-b.nose < -a.width/2);
  assert.equal(replay(a,approach("car",55,321+a.v)).outcome,"near");
  assert.equal(replay(a,approach("car",55,322+a.v)).outcome,"miss");
  assert.equal(replay(approach("semi",55,300),b).outcome,"collision");
  const parked=approach("pickup",0,50);
  assert.equal(replay(parked,parked).end,0);
  assert.equal(replay(parked,a).outcome,"miss");
  assert.equal(positions(parked,a,40).y,50);
  const tractor=approach("tractor",0,10);
  assert.equal(replay(tractor,a).outcome,"collision");
  assert.equal(replay(tractor,tractor).end,0);
  assert.ok(Number.isFinite(replay(parked,approach("semi",1,1000)).end));
});

test("playback uses elapsed time, pauses, seeks and cancels on edits",()=>{
  const {fields:f,step,pending,parts,events}=simulatorUI(read("../safety/simulator/index.html"));
  f.rate.value="1";
  f.hitDemo.click();
  assert.equal(f.outcome.textContent,"Collision · 3.41 s");
  assert.equal(pending(),1);
  step(1000);
  assert.equal(f.elapsed.textContent,"1.00 s");
  assert.equal(f.clockA.textContent,"60 mph · 2.53 s");
  assert.match(parts.rigA.transform,/translate\(0 212/);
  assert.match(parts.rigB.transform,/translate\(212/);
  f.play.click();
  assert.equal(pending(),0);
  f.rate.value=".25";
  f.play.click();
  step(1000);
  assert.equal(f.elapsed.textContent,"1.25 s");
  f.seek.value=2.5;
  f.seek.input();
  assert.equal(pending(),0);
  assert.equal(f.elapsed.textContent,"2.50 s");
  f.play.click();
  step(9000);
  assert.equal(pending(),0);
  assert.equal(f.elapsed.textContent,"3.41 s");
  assert.equal(parts.contact.visibility,"visible");
  f.play.click();
  assert.equal(f.elapsed.textContent,"0.00 s");
  assert.equal(parts.contact.visibility,"hidden");
  f.restart.click();
  assert.equal(pending(),1);
  f.driverMph.value="35";
  f.driverMph.input();
  assert.equal(pending(),0);
  assert.equal(f.transport.hidden,true);
  assert.match(f.plan.innerHTML,/35 mph/);
  f.solarMode.click();
  f.missDemo.click();
  assert.equal(f.outcome.textContent,"Near miss · 0.25 s gap");
  assert.doesNotMatch(f.plan.innerHTML,/rowHatch|NaN|Infinity/);
  f.moment.click();
  assert.equal(pending(),0);
  assert.equal(parts.contact.visibility,"hidden");
  assert.match(f.clockA.textContent,/Passed/);
  const time=f.elapsed.textContent;
  f.plan.clientWidth=268;
  events.resize();
  assert.equal(f.elapsed.textContent,time);
  f.endReplay.click();
  f.driverType.value="semi"; f.driverType.change();
  f.missDemo.click();
  assert.match(f.outcome.textContent,/Near miss · 0\.37 s gap/);
  f.reset.click();
  assert.equal(pending(),0);
  assert.equal(f.rate.value,"1");
  assert.match(f.plan.innerHTML,/data-layer="chain-link"/);
  f.driverMph.value="0"; f.driverMph.input();
  f.otherMph.value="0"; f.otherMph.input();
  assert.equal(f.play.disabled,true);
});

test("first mutual sight uses both moving positions, including terrain, weeds and fence debris",()=>{
  const {approach,firstSight,ray}=simulatorModel();
  const a=approach("car",55,300),b=approach("car",35,250);
  const field={edge:30,edgeOther:30,crop:10,bank:0};
  const equalTime=firstSight(field,a,a);
  assert.ok(Math.abs(equalTime-240/a.v)<1e-6);
  const skew={...field,edge:35,edgeOther:55};
  const t=firstSight(skew,a,b);
  assert.ok(Math.abs(35/(b.feet-b.v*t)+55/(a.feet-a.v*t)-1)<1e-6);
  assert.equal(ray({...skew,back:a.feet-a.v*t},b.feet-b.v*t).status,"clear");
  assert.equal(firstSight({...field,crop:0},a,b),0);
  assert.ok(Math.abs(firstSight({...field,crop:0,bank:5},a,a)-234/a.v)<1e-6);
  const solar={...field,kind:"solar",edge:100,edgeOther:100,fenceX:80,fenceY:80,crop:15,gap:4};
  assert.equal(firstSight(solar,a,a),0);
  for(const extra of [{weeds:4},{debris:4}]) {
    assert.ok(Math.abs(firstSight({...solar,...extra},a,a)-140/a.v)<1e-6);
  }
  const parked=approach("car",0,300);
  assert.equal(firstSight(field,parked,parked),null);
  assert.ok(Math.abs(firstSight(field,a,parked)-(300-30/.9)/a.v)<1e-6);
});

test("first sight captures an opening that closes again before the intersection",()=>{
  const {approach,firstSight,ray,response,stateAt}=simulatorModel();
  const p={kind:"solar",bank:-4,edge:162,edgeOther:83,crop:10.25,gap:7,
    driver:4.8,other:9.3,fenceX:159,fenceY:17,debris:4.5,weeds:7.75};
  const a=approach("pickup",80,164,.7),b=approach("van",54,789);
  const visible=t=>ray({...p,back:a.feet-a.v*t},b.feet-b.v*t).status;
  const seen=firstSight(p,a,b);
  assert.equal(visible(0),"intercepted");
  assert.ok(Math.abs(seen-.49537136)<1e-6);
  assert.equal(visible(seen),"clear");
  assert.equal(visible(1.2),"intercepted");
  assert.equal(stateAt(response(a,seen,true),1.2).phase,"Braking");
});

test("each full response coasts through reaction and lag, brakes to rest and stays there",()=>{
  const {approach,response,stateAt,positions,encounter,replay}=simulatorModel();
  const car=approach("car",35,300),stop=response(car,0,true);
  assert.equal(stop.brakeAt,2.5);
  assert.equal(stop.eta,null);
  assert.equal(stateAt(stop,1).phase,"Reacting");
  assert.equal(stateAt(stop,2.5).v,car.v);
  assert.ok(Math.abs(stateAt(stop,3.5).v-(car.v-32.174*.30))<1e-9);
  assert.equal(stateAt(stop,stop.stopAt+200).v,0);
  assert.ok(Math.abs(positions(stop,car,20).y-(300-car.stop))<1e-9);
  const air=response(approach("semi",45,600,1.2),.8,true);
  assert.equal(air.brakeAt,2.5);
  assert.equal(stateAt(air,.7).phase,"View blocked");
  assert.equal(stateAt(air,2.25).phase,"Brake lag");
  assert.equal(stateAt(air,2.6).phase,"Braking");
  assert.equal(stateAt(response(car,null,true),10).v,car.v);
  assert.equal(stateAt(response(car,0,false),10).v,car.v);
  assert.equal(replay(car,car).outcome,"collision");
  assert.equal(replay(stop,car).outcome,"miss");
  assert.ok(replay(stop,stop).end>=stop.stopAt);
  assert.equal(encounter(stop,car).impact,null);
  const fast=approach("car",40,300),slower=response(fast,0,true);
  assert.equal(replay(slower,fast).outcome,"near");
  assert.equal(replay(fast,slower).outcome,"near");
  assert.equal(replay(slower,slower).outcome,"collision");
  assert.ok(Math.abs(stateAt(slower,slower.eta).back)<1e-7);
  for(const secs of [NaN,-1,5.1]) assert.throws(()=>approach("car",55,300,secs));
});

test("a vehicle stopped on a boundary still occupies the other path",()=>{
  const {approach,response,encounter,replay}=simulatorModel();
  const d=approach("car",35,300).stop;
  const late=approach("car",15,500);
  for(const extra of [9,0,-12]) {
    const stopped=response(approach("car",35,d+extra),0,true);
    assert.ok(stopped.stopAt<late.eta);
    assert.equal(encounter(stopped,late).impact,(500-9)/late.v);
    assert.equal(replay(stopped,late).outcome,"collision");
  }
  for(const extra of [9.01,-12.01]) {
    const clear=response(approach("car",35,d+extra),0,true);
    assert.equal(encounter(clear,late).impact,null);
    assert.ok(Number.isFinite(replay(clear,late).end));
  }
});

test("both independent braking settings update the replay, arrival, baseline and reset",()=>{
  const {fields:f,parts,step,pending}=simulatorUI(read("../safety/simulator/index.html"));
  const select=(id,value)=>{f[id].value=value;f[id].change()};
  f.rate.value="1";
  f.solarMode.click();
  select("driverBrake","full");
  select("otherBrake","none");
  f.driverReaction.validity={valid:true};
  f.driverReaction.value="2.5"; f.driverReaction.input();
  f.hitDemo.click();
  assert.match(f.sightTime.textContent,/1\.55 s/);
  assert.match(f.driverRange.textContent,/Contact before slowing/);
  assert.match(f.phaseA.textContent,/View blocked · 1\.55 s/);
  assert.equal(parts.visibleRay.visibility,"hidden");
  f.viewSight.click();
  assert.equal(pending(),0);
  assert.equal(parts.visibleRay.visibility,"visible");
  assert.match(f.phaseA.textContent,/Reacting · 2\.50 s/);
  assert.equal(f.phaseB.textContent,"No braking");
  f.endReplay.click();
  f.reset.click();
  select("driverBrake","none");
  f.bare.click();
  f.equal.click();
  for(const id of ["driverMph","otherMph"]) { f[id].value="35";f[id].input() }
  select("otherBrake","full");
  assert.match(f.impact.textContent,/No overlap/);
  assert.match(f.comparison.textContent,/contact at/);
  assert.equal(f.otherArrival.textContent,"Stops");
  f.play.click();
  step(3500);
  assert.equal(f.phaseB.textContent,"Braking");
  assert.equal(parts.rigBLights.visibility,"visible");
  assert.equal(parts.rigALights.visibility,"hidden");
  assert.match(f.clockB.textContent,/15 mph/);
  assert.match(f.clockA.textContent,/35 mph/);
  select("driverBrake","full");
  assert.equal(pending(),0);
  f.play.click();
  step(12000);
  assert.equal(f.phaseA.textContent,"Stopped");
  assert.equal(f.phaseB.textContent,"Stopped");
  assert.equal(parts.contact.visibility,"hidden");
  f.driverReaction.validity={valid:true};
  f.driverReaction.value="1.2";
  f.driverReaction.input();
  select("otherBrake","none");
  f.swap.click();
  assert.equal(f.otherBrake.value,"full");
  assert.equal(+f.otherReaction.value,1.2);
  f.reset.click();
  assert.equal(f.otherBrake.value,"full");
  assert.equal(+f.otherReaction.value,.5);
  assert.equal(f.comparison.hidden,false);
});


test("driver cameras swap eye heights, both setback pairs and actual moving footprints",()=>{
  const {camera,approach,response,stateAt}=simulatorModel();
  const p={driver:3.5,other:7.6,edge:102,edgeOther:81,fenceX:50,fenceY:38};
  const a=response(approach("car",25,300,1),0,true);
  const b=response(approach("semi",35,410,2),0,false);
  for(const time of [0,2,6,9]) {
    const u=camera(p,a,b,time,false),v=camera(p,a,b,time,true);
    assert.deepEqual([u.eye,u.targetEye,u.edge,u.end,u.wire,u.wireEnd],[3.5,7.6,102,81,50,38]);
    assert.deepEqual([v.eye,v.targetEye,v.edge,v.end,v.wire,v.wireEnd],[7.6,3.5,81,102,38,50]);
    assert.deepEqual(u.motion,stateAt(a,time));
    assert.deepEqual(v.motion,stateAt(b,time));
    assert.deepEqual(u.cross,v.motion);
    assert.deepEqual(v.cross,u.motion);
    assert.equal(u.front,v.motion.back-b.nose);
    assert.equal(v.front,u.motion.back-a.nose);
    assert.ok(Math.abs(u.rear-u.front-70)<1e-9);
    assert.ok(Math.abs(v.far-v.near-6)<1e-9);
    assert.equal(u.near,u.motion.back-b.width/2);
  }
  assert.equal(camera(p,a,b,9,false).motion.phase,"Stopped");
  assert.ok(camera(p,a,b,9,true).motion.back<0);
});

test("driver pane follows first sight, seeks, switches seats and enlarges on a single clock",()=>{
  const {fields:f,parts,step,pending}=simulatorUI(read("../safety/simulator/index.html"));
  f.rate.value="1";
  f.solarMode.click();
  f.driverBrake.value="full";f.driverBrake.change();
  f.povPlay.click();
  step(1000);
  assert.equal(f.povLine.textContent,"Eye line blocked");
  assert.equal(f.povSpeed.textContent,"60 mph · Driving");
  f.povB.click();
  assert.equal(f.direction.textContent,"from the left");
  assert.equal(f.povSpeed.textContent,"60 mph · Driving");
  f.look.click();
  assert.equal(f.look.textContent,"Look left");
  f.expand.click();
  assert.equal(f.expand.textContent,"Split view");
  assert.equal(pending(),1);
  step(250);
  assert.equal(f.elapsed.textContent,"1.25 s");
  f.viewSight.click();
  assert.equal(pending(),0);
  assert.equal(f.povLine.textContent,"Eye line clear");
  assert.equal(parts.visibleRay.visibility,"visible");
  f.povA.click();
  assert.equal(f.elapsed.textContent,"1.55 s");
  assert.equal(f.povSpeed.textContent,"60 mph · Reacting");
  assert.equal(f.look.textContent,"Look right");
  f.seek.value=.25;f.seek.input();
  assert.equal(f.povLine.textContent,"Eye line blocked");
  assert.equal(f.povPlay.textContent,f.play.textContent);
  f.povPlay.click();
  step(8000);
  assert.equal(pending(),0);
  assert.equal(f.povPlay.textContent,"↻ Replay");
  assert.equal(f.elapsed.textContent,"3.41 s");
  f.povPlay.click();
  assert.equal(pending(),1);
  f.reset.click();
  assert.equal(pending(),0);
  assert.equal(f.direction.textContent,"from the right");
  assert.equal(f.look.textContent,"Look ahead");
  assert.equal(f.expand.textContent,"Enlarge");
});

test("POV speed follows braking, parked vehicles, edits and a near miss",()=>{
  const {fields:f,step,pending}=simulatorUI(read("../safety/simulator/index.html"));
  f.rate.value="1";
  f.driverBrake.value="none"; f.driverBrake.change();
  f.bare.click();
  f.equal.click();
  for(const id of ["driverMph","otherMph"]) { f[id].value=35;f[id].input() }
  f.otherBrake.value="full";f.otherBrake.change();
  f.povB.click();
  f.povPlay.click();
  step(3500);
  assert.equal(f.povSpeed.textContent,"15 mph · Braking");
  f.povA.click();
  assert.equal(f.povSpeed.textContent,"35 mph · Driving");
  f.otherType.value="bus";f.otherType.change();
  assert.equal(pending(),0);
  f.povB.click();
  assert.match(f.povDriver.textContent,/Bus · 6.5 ft/);
  f.otherMph.value=0;f.otherMph.input();
  assert.equal(f.povSpeed.textContent,"0 mph · Stopped");
  f.reset.click();
  f.missDemo.click();
  f.moment.click();
  assert.equal(f.povLine.textContent,"Past centerline");
  assert.equal(pending(),0);
});


test("replay separates the initial obstruction summary from current visibility",()=>{
  const {fields:f}=simulatorUI(read("../safety/simulator/index.html"));
  f.solarMode.click();
  assert.equal(f.feedback.hidden,false);
  assert.match(f.status.textContent,/block the view/);
  f.hitDemo.click();
  f.viewSight.click();
  assert.equal(f.feedback.hidden,true);
  assert.equal(f.povLine.textContent,"Eye line clear");
  assert.match(f.sectionTitle.textContent,/starting positions/);
  f.moment.click();
  assert.equal(f.feedback.hidden,true);
  f.endReplay.click();
  assert.equal(f.feedback.hidden,false);
  assert.equal(f.sectionTitle.textContent,"2. Side view along the sight line");
});
test("a centered right-angle strike removes only normal closing speed",()=>{
  const {approach,impactLoads}=simulatorModel();
  const a=approach("car",55,300),b=approach("car",55,289.5);
  const x=impactLoads(a,b,3400,3400,120);
  assert.equal(x.corner,false);
  assert.equal(x.a.area,"Front end");
  assert.equal(x.b.area,"Left side · driver row");
  assert.ok(Math.abs(x.a.omega)+Math.abs(x.b.omega)<1e-9);
  assert.equal(x.a.dx,0);
  assert.ok(Math.abs(x.a.dy-a.v/2)<1e-9);
  assert.ok(Math.abs(x.a.seatMph-27.5)<1e-9);
  assert.ok(Math.abs(x.a.meanG-27.5*5280/3600/(32.174*.120))<1e-8);
  assert.ok(Math.abs(x.energy-.25*3400*.45359237*(55*.44704)**2/1000)<1e-8);
  const flip=impactLoads(b,a,3400,3400,120);
  assert.equal(flip.a.area,"Right side · driver row");
  assert.ok(Math.abs(flip.b.meanG-x.a.meanG)<1e-9);
  const heavy=impactLoads(a,b,6800,3400,120);
  assert.ok(Math.abs(heavy.a.meanG*2-heavy.b.meanG)<1e-8);
  assert.ok(Math.abs(heavy.a.dy*6800+heavy.b.dy*3400)<1e-8);
  const short=impactLoads(a,b,3400,3400,80);
  assert.ok(Math.abs(short.a.meanG-1.5*x.a.meanG)<1e-9);
  assert.equal(short.energy,x.energy);
});

test("corner impact uses braking speeds and rotation, no severity for misses or existing overlap",()=>{
  const {approach,impactLoads,response,encounter,stateAt,reaction,effectLength}=simulatorModel();
  const c=approach("car",55,300,1);
  const loads=(a,b)=>impactLoads(a,b,3400,3400,120);
  const x=loads(c,c);
  assert.equal(x.corner,true);
  assert.equal(x.a.meanG,x.b.meanG);
  assert.ok(x.a.omega<0 && x.b.omega>0);
  assert.ok(x.a.vehicleMph<x.a.seatMph);
  assert.equal(x.a.area,"Front right corner");
  assert.equal(x.b.area,"Front left corner");
  const braked=response(c,0,true),slow=loads(braked,braked);
  assert.equal(slow.a.mph,stateAt(braked,encounter(braked,braked).impact).mph);
  assert.ok(slow.a.meanG<x.a.meanG && slow.energy<x.energy);
  const parked=approach("car",0,25);
  assert.equal(loads(c,parked),null);
  assert.equal(loads(c,approach("car",55,337)),null);
  assert.ok(loads(approach("car",0,2),approach("car",0,2)).unavailable);
  assert.ok(loads(c,approach("car",55,321)).unavailable);
  assert.throws(()=>impactLoads(c,c,0,3400,120),/Invalid/);
  assert.equal(reaction(null,false,.1),null);
  assert.equal(reaction(x,false,effectLength),null);
  assert.equal(reaction(x,false,0),null);
  assert.ok(reaction(x,false,.09).pitch>0);
  assert.ok(Math.abs(reaction(x,true,.09).pitch-reaction(x,false,.09).pitch)<1e-8);
});

test("impact reaction holds contact time, supports pause and seek, and cancels on exit",()=>{
  const {fields:f,pending,step,parts}=simulatorUI(read("../safety/simulator/index.html"));
  f.rate.value="1";
  f.hitDemo.click();
  assert.equal(f.impactFx.checked,true);
  assert.equal(f.loadData.hidden,false);
  assert.match(f.loadGA.textContent,/10\.9 g/);
  assert.match(f.loadSummary.textContent,/120 ms/);
  step(3480);
  assert.equal(f.elapsed.textContent,"3.41 s");
  assert.equal(parts.contact.visibility,"visible");
  assert.equal(f.povLine.textContent,"Impact illustration");
  assert.equal(pending(),1);
  f.povPlay.click();
  assert.equal(pending(),0);
  f.povB.click();
  assert.equal(f.povLine.textContent,"Impact illustration");
  f.povPlay.click();
  step(800);
  assert.equal(pending(),0);
  assert.equal(f.povPlay.textContent,"↻ Replay");
  assert.equal(f.elapsed.textContent,"3.41 s");
  f.seek.value=.75;f.seek.input();
  assert.doesNotMatch(f.povLine.textContent,/Impact/);
  f.impactFx.checked=false;f.impactFx.change();
  f.restart.click();step(3480);
  assert.equal(pending(),0);
  assert.match(f.phaseA.textContent,/Avg. 10\.9 g/);
  f.endReplay.click();
  f.missDemo.click();step(6500);
  assert.equal(f.loadData.hidden,true);
  assert.match(f.loadSummary.textContent,/No vehicle contact/);
  assert.equal(parts.contact.visibility,"hidden");
  assert.equal(pending(),0);
});

test("mass, loading time and selected view persist across play and exit",()=>{
  const {fields:f,pending,step}=simulatorUI(read("../safety/simulator/index.html"));
  f.rate.value="1";
  f.solarMode.click();
  f.expand.click();
  f.otherType.value="semi";f.otherType.change();
  assert.equal(+f.massB.value,65000);
  f.massB.value="48000";f.massB.input();
  const initial=f.loadGB.textContent;
  f.pulse.value="80";f.pulse.change();
  assert.notEqual(f.loadGB.textContent,initial);
  f.play.click();step(1000);
  assert.equal(f.expand.textContent,"Split view");
  f.endReplay.click();
  assert.equal(pending(),0);
  assert.equal(f.expand.textContent,"Split view");
  assert.equal(+f.massB.value,48000);
  f.swap.click();
  assert.equal(+f.massA.value,48000);
  f.massA.value="";f.massA.input();
  assert.equal(f.loadData.hidden,true);
  assert.match(f.loadSummary.textContent,/loaded weight/);
  f.reset.click();
  assert.equal(+f.massA.value,3400);
  assert.equal(f.expand.textContent,"Enlarge");
  assert.equal(+f.pulse.value,120);
});

test("playing, jumping and exiting preserve the stage without scrolling the page",()=>{
  const html=read("../safety/simulator/index.html");
  assert.doesNotMatch(html.split("</style>")[0],/\[data-replay/);
  const {fields:f,step}=simulatorUI(html);
  for(const id of ["stage","povPane","screens","pov"]) f[id].scrollIntoView=()=>assert.fail("unexpected scroll to "+id);
  f.rate.value="1";
  let height;
  f.plan.setAttribute=(key,value)=>{if(key==="height") height=value};
  for(const width of [260,334,500]) {
    f.plan.clientWidth=width;
    f.solarMode.click();
    f.bothView.click();
    const preview=height;
    assert.ok(preview>0);
    f.povPlay.click();
    step(550);
    assert.equal(height,preview);
    f.viewSight.click();
    f.moment.click();
    assert.equal(height,preview);
    f.endReplay.click();
    assert.equal(height,preview);
    f.missDemo.click();
    step(8500);
    assert.equal(height,preview);
    f.endReplay.click();
  }
});

const solarScene={mode:"synthetic",kind:"solar",tilt:100,back:300,distance:300,
  edge:80,edgeOther:80,fenceX:80,fenceY:80,bank:0,crop:15,gap:2.5,weeds:1.5,debris:2,driver:3.5,other:3.5};

test("solar rows pivot together within the setbacks and leave the aisles open",()=>{
  const {tracker,profile,ray}=simulatorModel();
  const full=tracker(solarScene);
  assert.equal(full.rows.length,31);
  for(const tilt of [-100,-50,0,50,100]) {
    const p={...solarScene,tilt},rack=tracker(p);
    assert.equal(Math.sign(rack.angle),Math.sign(tilt));
    assert.ok(Math.abs(rack.angle)<Math.PI/2);
    assert.ok(rack.low>=p.gap-1e-9 && rack.high<=p.crop+1e-9);
    for(const [i,row] of rack.rows.entries()) {
      assert.equal(row.axis,full.rows[i].axis);
      assert.ok(row.left>=p.edge && row.right<=rack.farX);
      assert.equal(rack.bottom(row,row.axis)+rack.thick/2,8.75);
      assert.ok(Math.abs(Math.hypot(row.right-row.left,rack.bottom(row,row.right)-rack.bottom(row,row.left))-16)<1e-8);
    }
    const section=profile(p,300);
    assert.equal(section.fences.length,2);
    assert.equal(section.sections.filter(s=>s.post).length,5);
    // With reversed tilt the ray exits the fifth row before its low edge.
    assert.equal(section.hits.length,tilt===100?5:tilt===-100?4:0);
  }
  assert.equal(ray({...solarScene,tilt:0},300).status,"clear");
  assert.equal(ray({...solarScene,tilt:0,debris:4},300).debrisHit,true);
  assert.equal(profile({...solarScene,crop:0,gap:0},300).sections.length,0);
  assert.throws(()=>tracker({...solarScene,tilt:101}),/tilt/);
});

test("first sight and static contact follow the actual tilted edge at both setbacks",()=>{
  const {approach,compare,firstSight,ray}=simulatorModel();
  const a=approach("car",55,300);
  for(const tilt of [-100,100]) {
    const p={...solarScene,edge:95,edgeOther:82,tilt};
    const rise=p.crop-p.gap-.25,run=Math.sqrt(16**2-rise**2);
    const x=p.edge+8+Math.sign(tilt)*run*((p.driver-p.gap-.25)/rise-.5);
    // From the right, the first contact is the underside of the tilted panel.
    const entry=tilt>0?x:x-.25*run/rise;
    const seen=firstSight(p,a,a);
    assert.ok(Math.abs(seen-(300-p.edgeOther-entry)/a.v)<1e-6);
    assert.ok(Math.abs(compare(p).combined.contactFt-entry/(1-p.edgeOther/p.back))<1e-7);
    for(const offset of [-.001,.001]) {
      const back=a.feet-a.v*(seen+offset);
      assert.equal(ray({...p,back},back).status,offset<0?"intercepted":"clear");
    }
  }
  assert.equal(firstSight({...solarScene,tilt:0},a,a),0);
  const corner={...solarScene,tilt:0,back:301,debris:5};
  const station=compare(corner).combined.contactFt;
  assert.notEqual(ray(corner,station).status,"clear");
  assert.equal(ray(corner,station-.0001).status,"clear");
});

test("opening and resetting show the solar example with one closed perimeter",()=>{
  const {fields:f}=simulatorUI(read("../safety/simulator/index.html"));
  function initial() {
    assert.equal(f.settings.hidden,true);
    assert.equal(f.solarGuide.hidden,false);
    assert.equal(+f.tilt.value,100);
    assert.equal(+f.gapValue.value,2.5);
    for(const id of ["edge","edgeOther","fenceX","fenceY"]) assert.equal(+f[id].value,80);
    assert.match(f.plan.innerHTML,/data-layer="tracker"/);
    assert.match(f.plan.innerHTML,/data-layer="chain-link"><path d="M[^"]+ h[^"]+ v[^"]+ h-[^"]+ Z"/);
    assert.match(f.profile.innerHTML,/data-layer="rack-section"/);
    assert.match(f.sightTime.textContent,/1\.55 s/);
  }
  initial();
  f.bothView.click();
  assert.equal((f.plan.innerHTML.match(/data-layer="tracker"/g)||[]).length,31);
  f.advanced.click();
  f.tiltFlat.click();
  assert.equal(f.povLine.textContent,"Eye line clear");
  f.tiltAway.click();
  assert.match(f.sightTime.textContent,/1\.45 s/);
  f.cropMode.click();
  assert.match(f.plan.innerHTML,/rowHatch/);
  assert.doesNotMatch(f.plan.innerHTML,/data-layer="tracker"|chain-link/);
  f.solarMode.click();
  assert.equal(+f.tilt.value,-100);
  f.reset.click();
  initial();
});

test("top speed readouts follow the selected seat and actual brake onset",()=>{
  const {fields:f,step}=simulatorUI(read("../safety/simulator/index.html"));
  for(const el of [f.clockA,f.clockB,f.phaseA,f.phaseB,f.povSpeed])
    el.setAttribute=(k,v)=>{if(k==="data-motion") el.motion=v};
  f.rate.value="1";
  f.driverType.value="semi"; f.driverType.change();
  f.driverBrake.value="full"; f.driverBrake.change();
  f.otherBrake.value="none"; f.otherBrake.change();
  f.tiltFlat.click();
  f.povPlay.click();
  step(300);
  assert.equal(f.povSpeed.motion,"driving");
  assert.match(f.povSpeed.textContent,/Reacting/);
  step(400);
  assert.equal(f.povSpeed.motion,"driving");
  assert.match(f.povSpeed.textContent,/Brake lag/);
  step(400);
  assert.equal(f.povSpeed.motion,"braking");
  assert.match(f.povSpeed.textContent,/Braking/);
  assert.equal(f.clockA.motion,"braking");
  assert.equal(f.phaseA.motion,"braking");
  assert.equal(f.clockB.motion,"driving");
  f.povB.click();
  assert.equal(f.povSpeed.textContent,"60 mph · Driving");
  assert.equal(f.povSpeed.motion,"driving");
});

test("both approaches open and reset to the same 60 mph fast response",()=>{
  const {fields:f}=simulatorUI(read("../safety/simulator/index.html"));
  const defaults=()=>{
    for(const id of ["driver","other"]){
      assert.equal(+f[id+"Mph"].value,60);
      assert.equal(+f[id+"MphValue"].value,60);
      assert.equal(f[id+"Brake"].value,"full");
      assert.equal(+f[id+"Reaction"].value,.5);
      assert.match(f[id+"Range"].textContent,/Braking at 2\.05 s · 51 mph at contact/);
    }
    assert.equal(+f.dustAmount.value,1);
    assert.equal(+f.windSpeed.value,8);
    assert.equal(+f.windTo.value,1);
    assert.match(f.sightTime.textContent,/1\.55 s/);
    assert.equal(f.impact.textContent,"3.41 s to first contact");
  };
  defaults();
  for(const id of ["driver","other"]){
    f[id+"Mph"].value=35; f[id+"Mph"].input();
    f[id+"Brake"].value="none"; f[id+"Brake"].change();
    const r=f[id+"Reaction"]; r.validity={valid:true}; r.value="2.5"; r.input();
  }
  f.windSpeed.value=18;f.windSpeed.input();
  f.windTo.value="4";f.windTo.change();
  f.dustAmount.value="0";f.dustAmount.change();
  f.reset.click();
  defaults();
});

test("wind advects both wakes in the same frame and size and speed scale emission",()=>{
  const {approach,dustTrail,dustSlots,stateAt}=simulatorModel();
  const calm={speed:0,to:0,amount:1},east={...calm,speed:12};
  const car=approach("car",60,300),heavy=approach("semi",60,300),slow=approach("car",25,300);
  const time=1.17;
  for(const across of [true,false]){
    const still=dustTrail(car,time,across,calm);
    assert.ok(still.length>20 && still.length<=dustSlots);
    assert.equal(new Set(still.map(f=>f.slot)).size,still.length);
    const rear=stateAt(car,time).back+car.length-car.nose;
    assert.ok(still.every(f=>(across?f.x:f.y)>rear));
    assert.ok(still[0].base>still.at(-1).base && still[0].alpha<still.at(-1).alpha);
    const blown=dustTrail(car,time,across,east);
    assert.ok(blown.length<still.length);
    const west=dustTrail(car,time,across,{...east,to:4});
    for(const f of blown){
      const old=still.find(s=>s.slot===f.slot);
      const reverse=west.find(s=>s.slot===f.slot);
      assert.ok(f.x>reverse.x && Math.abs(f.y-reverse.y)<1e-9);
      assert.ok(f.radius>old.radius && f.alpha<=old.alpha);
    }
    const big=dustTrail(heavy,time,across,calm),small=dustTrail(slow,time,across,calm);
    const height=trail=>Math.max(...trail.map(s=>s.height));
    const mass=trail=>trail.reduce((a,s)=>a+s.radius*s.alpha,0);
    assert.ok(height(small)<height(still) && height(still)<height(big) && height(big)<15);
    assert.ok(mass(small)<mass(still) && mass(still)<mass(big));
    assert.ok(mass(dustTrail(car,time,across,{...calm,amount:1.65}))>mass(still));
    assert.deepEqual(dustTrail(car,time,across,calm),still);
  }
});

test("wakes follow the rear at emission, thin after stopping and never start for parked vehicles",()=>{
  const {approach,response,stateAt,dustTrail}=simulatorModel();
  const wind={amount:1,speed:0,to:0};
  const car=response(approach("car",35,300,.5),0,true);
  assert.equal(dustTrail(approach("car",0,300),0,false,wind).length,0);
  assert.equal(dustTrail(car,2,false,{...wind,amount:0}).length,0);
  const start=dustTrail(car,0,false,wind);
  assert.ok(start.length>0 && start.every(f=>f.y>300));
  const t=car.stopAt+.2;
  const old=dustTrail(car,t,false,wind);
  assert.ok(old.length>0);
  for(const f of old) {
    assert.ok(t-f.age<car.stopAt);
    const rear=stateAt(car,t-f.age).back+car.length-car.nose;
    assert.ok(f.y>=rear && f.y<rear+4);
  }
  assert.equal(dustTrail(car,car.stopAt+4,false,wind).length,0);
});

test("changing wind and switching seats at a paused frame keeps the same crossing and dust history",()=>{
  const {fields:f,parts,step,pending}=simulatorUI(read("../safety/simulator/index.html"));
  f.play.click();step(1000);f.play.click();
  assert.equal(pending(),0);
  assert.equal(parts.dustA.visibility,"visible");
  assert.equal(parts.dustB.visibility,"visible");
  const expected=[f.impact.textContent,f.sightTime.textContent,f.elapsed.textContent,f.driverStop.textContent];
  for(const layer of [parts.dustA,parts.dustB])
    layer.children=Array.from({length:64},()=>({setAttribute(k,v){this[k]=v}}));
  const trails=()=>JSON.stringify([parts.dustA,parts.dustB].map(layer=>
    layer.children.map(f=>f.opacity?[f.opacity,f.transform]:null)));
  f.windSpeed.input();
  const before=trails();
  f.windTo.value="5";f.windTo.change();
  assert.notEqual(trails(),before);
  f.povB.click();
  f.windTo.value="1";f.windTo.change();
  assert.equal(trails(),before);
  f.dustAmount.value="0";f.dustAmount.change();
  assert.equal(parts.dustA.visibility,"hidden");
  assert.equal(parts.dustB.visibility,"hidden");
  assert.equal(pending(),0);
  assert.deepEqual([f.impact.textContent,f.sightTime.textContent,f.elapsed.textContent,f.driverStop.textContent],expected);
  f.dustAmount.value="1";f.dustAmount.change();
  f.seek.value=2.6;f.seek.input();
  assert.notEqual(trails(),before);
  f.seek.value=1;f.seek.input();
  assert.equal(trails(),before);
  f.driverMph.value="0";f.driverMph.input();
  assert.equal(parts.dustA.visibility,"hidden");
  assert.equal(parts.dustB.visibility,"visible");
});
