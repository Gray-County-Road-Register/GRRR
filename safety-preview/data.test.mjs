import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCrashes, mapRoads, nearestRoad, publishedObservations} from "./data.mjs";

function crash(id) {
  return {
    attributes: {
      OBJECTID: id, ACCIDENT_KEY: "private-" + id, ACC_COUNTY: "GRAY",
      ACC_YEAR: "2025", ACC_SEVERITY: "INJURY", MOST_SERIOUS_INJURY: "D",
      DRIVER_AGES: "private", REPORT_IMAGE_LINK: "not-for-export"
    },
    geometry: {x: -100.3456123, y: 37.8529876}
  };
}

function source(rows, options = {}) {
  let reads = 0;
  return async (url, init) => {
    assert.equal(url.hostname, "kanplan.ksdot.gov");
    assert.equal(init.redirect, "error");
    const query = url.searchParams;
    assert.equal(query.get("where"), "UPPER(ACC_COUNTY) = 'GRAY'");
    const ids = rows.map(r => r.attributes.OBJECTID);
    if (query.has("returnCountOnly")) return Response.json({count: rows.length});
    if (query.has("returnIdsOnly")) {
      if (++reads === 2 && options.changed) ids[0] = 999;
      return Response.json({objectIds: ids});
    }
    const requested = query.get("objectIds").split(",").map(Number);
    assert.ok(requested.length <= 100);
    assert.equal(query.get("outFields"), "OBJECTID,ACCIDENT_KEY,ACC_YEAR,ACC_SEVERITY,MOST_SERIOUS_INJURY,ACC_COUNTY");
    const features = rows.filter(r => requested.includes(r.attributes.OBJECTID));
    if (options.truncate) features.pop();
    return Response.json({features, spatialReference: {wkid: 4326}, exceededTransferLimit: options.limit});
  };
}

test("batches multiple pages, rounds points and exports only the display fields", async () => {
  const rows = Array.from({length: 103}, (_, i) => crash(i));
  rows[0].geometry = null;
  rows[1].geometry.x = -101.54;
  const result = await loadCrashes(source(rows));
  assert.equal(result.total, 103);
  assert.equal(result.missing, 1);
  assert.equal(result.outside, 1);
  assert.equal(result.crashes.length, 101);
  for (const point of result.crashes) {
    assert.deepEqual(point, {year: 2025, severity: "serious", lat: 37.853, lng: -100.346});
  }
});

test("rejects truncated results, changing inventories and duplicate stable IDs", async () => {
  const rows = [crash(1), crash(2)];
  for (const option of ["limit", "truncate", "changed"]) {
    await assert.rejects(loadCrashes(source(rows, {[option]: true})), /Incomplete|Missing|changed/);
  }
  rows[1].attributes.ACCIDENT_KEY = rows[0].attributes.ACCIDENT_KEY;
  await assert.rejects(loadCrashes(source(rows)), /duplicate/);
});

test("rejects county and classification drift", async () => {
  for (const change of [{ACC_COUNTY: "FORD"}, {ACC_SEVERITY: "FATAL"}, {ACC_YEAR: "?"}]) {
    const row = crash(1);
    Object.assign(row.attributes, change);
    await assert.rejects(loadCrashes(source([row])), /Invalid/);
  }
});

test("uses GRRR road geometry and endpoint derivation without carrying source identifiers", () => {
  const snapshot = JSON.parse(readFileSync(new URL("../data/gray-roads.geojson", import.meta.url)));
  const {roads, junctions} = mapRoads(snapshot);
  assert.equal(roads.length, 1985);
  assert.equal(junctions.length, 955);
  assert.deepEqual(Object.keys(roads[0].properties), ["name"]);
  assert.deepEqual(Object.keys(junctions[0]), ["lat", "lng", "legs", "name"]);
  const [lng, lat] = roads[0].geometry.coordinates[0];
  assert.equal(nearestRoad([roads[0]], {lat, lng}).road, roads[0].properties.name);
});

test("same-name sections stay separate and distant crashes stay unassigned", () => {
  const roads = [0, 1].map(i => ({properties: {name: "Main"},
    geometry: {type: "LineString", coordinates: [[-100, 37+i], [-100.1, 37+i]]}}));
  assert.deepEqual(nearestRoad(roads, {lat: 38.0005, lng: -100.05}),
    {road: "Main", segment: 1, distance: 56});
  assert.equal(nearestRoad(roads, {lat: 37.002, lng: -100.05}).segment, null);
});

test("pages public observations, matches exact segments and drops unrelated fields", async () => {
  const features = ["a","b"].map(NGSEGID => ({properties: {NGSEGID}}));
  const config = {url: "https://example.org", publishableKey: "public"};
  const pages = [[{id:"1",segment_id:"ng911:b",observed_on:"2025-05-03",category:"surface",
    condition:"fair",description:"Ruts",unrelated:"omit"}], [{id:"2",segment_id:"ng911:other"}], []];
  const results = await publishedObservations({features}, config, async url => {
    assert.equal(url.pathname, "/rest/v1/grrr_published");
    return Response.json(pages.shift());
  });
  assert.deepEqual(results, [{segment:1,date:"2025-05-03",category:"surface",condition:"fair",description:"Ruts"}]);
  await assert.rejects(publishedObservations({features}, config, async () => new Response("", {status:503})), /unavailable/);
});
