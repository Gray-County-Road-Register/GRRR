import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {runInNewContext} from "node:vm";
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

test("registry and rebuilt map link to the standalone hypothetical simulator", () => {
  const simulator = read("../safety/simulator/index.html");
  assert.match(read("../index.html"), /href="safety\/simulator\/"/);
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

  const fields = {};
  for (const m of html.split('<script id="model">')[0].matchAll(/<[^>]*\bid="([\w-]+)"[^>]*>/g)) {
    fields[m[1]] = {value:m[0].match(/ value="([^"]+)"/)?.[1],
      setAttribute(){}, addEventListener(event,fn){this[event]=fn}};
  }
  fields.windows.textContent = html.split('id="windows" type="application/json">')[1].split("</script>")[0];
  fields.year.value = "2024";
  const document = {getElementById:id=>fields[id],querySelectorAll:()=>[]};
  const model = html.split('<script id="model">')[1].split("</script>")[0];
  const ui = html.split("<script>")[1].split("</script>")[0];
  runInNewContext(model+"\n"+ui,{document,window:{addEventListener(){}}});
  function checkGraphics() {
    const svg = fields.plan.innerHTML + fields.profile.innerHTML;
    assert.doesNotMatch(svg,/NaN|Infinity|undefined/);
    const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(new Set([...Object.keys(fields),...ids]).size,Object.keys(fields).length+ids.length);
    for (const [,id] of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(id),id);
    for (const [,id] of svg.matchAll(/<use href="#([^"]+)"/g)) assert.ok(names.has(id),id);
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
  for(const vehicle of ["car","suv","pickup","van","bus","semi","tractor","custom"]) {
    fields.driverType.value=vehicle;
    fields.driverType.change();
    assert.ok(checkGraphics().includes("#tex-"+(vehicle==="custom"?"car":vehicle)));
  }
  fields.reset.click();
  assert.match(checkGraphics(),/#tex-leaves/);
  fields.solarMode.click();
  fields.lowDemo.click();
  assert.match(checkGraphics(),/url\(#modules\)/);
  fields.plan.clientWidth=280;
  fields.bare.click();
  assert.match(checkGraphics(),/url\(#tilled\)/);
  assert.doesNotMatch(fields.profile.innerHTML,/#tex-leaves|url\(#modules\)/);
});
