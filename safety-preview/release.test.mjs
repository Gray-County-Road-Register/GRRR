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
