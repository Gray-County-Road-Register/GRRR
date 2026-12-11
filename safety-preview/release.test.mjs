import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const source = JSON.parse(read("release.json"));
const page = read("../safety/index.html");
const data = JSON.parse(page.split('id="snapshot">')[1].split("</script>")[0]);

test("published records contain only approved display fields and derived matches", () => {
  assert.deepEqual(data.observations, []);
  assert.equal(data.asOf, source.asOf);
  assert.equal(data.crashes.length, 1007);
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
  assert.deepEqual(JSON.parse(read("../safety/by-road.json")), expected);
});
