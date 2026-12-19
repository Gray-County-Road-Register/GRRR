import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {distanceToRoad} from "../road-distance.mjs";
import {mapRoads} from "./data.mjs";

// Offline release checks. The reviewed run totals and representative rows below
// are fixtures, so the public checkout does not need the analysis work directory.
const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const hash = value => createHash("sha256").update(value).digest("hex");
const raw = read("../terrain/screen.json");
const terrain = JSON.parse(raw);
const {records, grades, lines, sites} = terrain;
const roads = readFileSync(new URL("../data/gray-roads.geojson", import.meta.url));
const source = JSON.parse(roads);
const {junctions} = mapRoads(source);
const distances = [250, 360, 495, 645];
const flags = new Set(("alignment bridge_change data_gap disagreement funding future incomplete_645 " +
  "lane_delta local_grading no_test offset_sign prior_gap rebuild seam short slope_watch split_tile " +
  "stress structure surface_work terrain uncertain").split(" "));

function tuple(row, size) {
  assert.ok(Array.isArray(row) && row.length === size, "unexpected public row shape");
}

function point(xy, key) {
  tuple(xy, 2);
  const [lat, lon] = xy;
  for (const n of xy) assert.ok(Number.isFinite(n) && n === +n.toFixed(5), key);
  assert.ok(lat > 37.4 && lat < 38.1 && lon > -100.70 && lon < -100.17, key);
  // Five decimal places round a local point by at most about 0.71 m.
  if (key.startsWith("R"))
    assert.ok(distanceToRoad(source.features[+key.slice(1) - 1], lat, lon) < 1, key);
}

test("terrain uses only the reviewed public schema and the original NG911 road order", () => {
  assert.deepEqual(Object.keys(terrain).sort(), ["asOf","grades","lines","records","roadSha256","sites","version"]);
  assert.equal(terrain.version, 1);
  assert.equal(terrain.asOf, "2026-12-19");
  assert.equal(terrain.roadSha256, "4bb0e02ddcef1527c02415bf179b97a8666f46fbbf542852460b9997ee6aba52");
  assert.equal(hash(roads), terrain.roadSha256);
  assert.equal(JSON.parse(read("../data/gray-roads-manifest.json")).sha256, terrain.roadSha256);
  assert.equal(source.features.length, 1985);
  assert.equal(junctions.length, 955);
  assert.equal(Object.keys(records).length, 2940);
  // JSON.parse silently accepts duplicate record keys.
  assert.equal(raw.match(/"[RJ]\d{4}"\s*:/g)?.length, 2940);
});

test("every road and junction retains its location, public flags and case accounting", () => {
  for (const [prefix, count, priorities, expected] of [
    ["R",1985,{P1:357,P2:885,P3:607,Base:136},[527380,70155,41699,3971]],
    ["J",955,{P1:66,P2:364,P3:213,Base:312},[18599,4070,936,57]]
  ]) {
    const counts = {P1:0,P2:0,P3:0,Base:0}, sums = [0,0,0,0];
    for (let i = 0; i < count; i++) {
      const key = prefix + String(i + 1).padStart(4,"0");
      tuple(records[key], 8);
      const [name, priority, xy, tags, total, held, uncertain, negative] = records[key];
      point(xy, key);
      assert.equal(name, prefix === "R" ? "" : junctions[i].name, key);
      if (prefix === "J") {
        assert.ok(Math.abs(xy[0] - junctions[i].lat) <= 0.0000051, key);
        assert.ok(Math.abs(xy[1] - junctions[i].lng) <= 0.0000051, key);
      }
      assert.ok(typeof priority === "string" && Object.hasOwn(counts, priority));
      counts[priority]++;
      assert.ok(Array.isArray(tags) && tags.every(tag => flags.has(tag)));
      assert.equal(new Set(tags).size, tags.length, key);
      assert.equal(tags.includes("no_test"), total === 0, key);
      assert.equal(tags.includes("uncertain"), uncertain > 0, key);
      assert.equal(tags.includes("terrain"), negative > 0, key);
      assert.ok(held + uncertain + negative <= total, key);
      records[key].slice(4).forEach((n, j) => {
        assert.ok(Number.isSafeInteger(n) && n >= 0, key);
        sums[j] += n;
      });
    }
    assert.deepEqual(counts, priorities);
    assert.deepEqual(sums, expected);
  }
});

test("grade peaks are unique per screened road and along-road distance", () => {
  const seen = new Set(), totals = [0,0,0,0];
  assert.equal(grades.length, 5448);
  for (const row of grades) {
    tuple(row, 5);
    const [key, ft, rise, start, end] = row;
    assert.ok(key.startsWith("R") && Object.hasOwn(records, key));
    assert.ok(records[key][4] > records[key][5], key + " has no screened cases");
    assert.ok(distances.includes(ft) && !seen.has(key + ft));
    seen.add(key + ft);
    totals[distances.indexOf(ft)]++;
    assert.ok(Number.isFinite(rise) && rise === +rise.toFixed(2));
    point(start, key);
    point(end, key);
  }
  for (const [key, row] of Object.entries(records)) {
    if (key.startsWith("R")) assert.equal(seen.has(key + 250), row[4] > row[5], key);
  }
  assert.deepEqual(totals, [1621,1441,1214,1172]);
  // Norris Ct loops back toward its start. Its endpoint chord is only about 67 ft.
  assert.deepEqual(grades.find(([key, ft]) => key === "R1966" && ft === 645),
    ["R1966",645,1.27,[37.5373,-100.63407],[37.53734,-100.63429]]);
});

test("conflict IDs are unique and reconcile to each record and both stress counts", () => {
  const cases = new Set(), counts = new Map(), stress = new Set();
  const totals = {R:[0,0,0,0,0],J:[0,0,0,0,0]};
  assert.equal(lines.length, 4028);
  for (const row of lines) {
    tuple(row, 6);
    const [key, ft, over, eye, target, id] = row;
    assert.ok(typeof key === "string" && Object.hasOwn(records, key) && distances.includes(ft));
    assert.ok(Number.isSafeInteger(id) && id > 0 && id <= 545979 && !cases.has(id));
    cases.add(id);
    assert.ok(over === 0 || over === 1);
    point(eye, key);
    point(target, key);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (over) stress.add(key);
    totals[key[0]][distances.indexOf(ft)]++;
    totals[key[0]][4] += over;
  }
  for (const [key, row] of Object.entries(records)) {
    assert.equal(counts.get(key) ?? 0, row[7], key);
    assert.equal(stress.has(key), row[3].includes("stress"), key);
  }
  assert.deepEqual(totals, {R:[53,299,1093,2526,2102],J:[4,22,7,24,31]});
});

test("sites publish only approved map text, IDs, categories and bounded geometry", () => {
  const seen = new Set();
  const counts = {bridge:0,future:0,lane:0,long:0,seam:0,slope:0,work:0};
  assert.equal(sites.length, 519);
  for (const row of sites) {
    tuple(row, 5);
    const [id, group, label, description, path] = row;
    assert.ok(Object.hasOwn(counts, group) && !seen.has(id));
    counts[group]++;
    seen.add(id);
    assert.equal(typeof label, "string");
    assert.equal(typeof description, "string");
    assert.ok(Array.isArray(path) && path.length > 0);
    if (group === "seam" || group === "bridge") assert.equal(path.length, 1);
    if (["lane","long","slope"].includes(group)) assert.equal(path.length, 2);
    for (const xy of path) point(xy, id);
  }
  assert.deepEqual(counts, {bridge:99,future:5,lane:159,long:8,seam:16,slope:205,work:27});
  // Pin the only free text outside NG911. Review edits for private input before updating.
  assert.equal(hash(JSON.stringify(sites.map(row => row.slice(0,4)))),
    "e2a97163ab1ebe19e0b13f0f19b62b8d11c85c631326ec6d200cc2962ce43b09");
});

test("reviewed examples retain direction, held status and longer-span evidence", () => {
  assert.equal(source.features[917].properties.NGSEGID, "1413247728918");
  assert.deepEqual(records.R0918, ["","P1",[37.8286,-100.63322],
    ["offset_sign","stress","terrain","uncertain"],826,0,289,157]);
  assert.deepEqual(records.J0169, ["E Ave A / Dell St","P1",[37.80647,-100.33723],
    ["incomplete_645","no_test","rebuild","structure"],0,0,0,0]);
  assert.deepEqual(records.R1985, ["","P2",[37.72007,-100.65235],["alignment"],72,72,0,0]);
  assert.deepEqual(lines.find(row => row[5] === 543832),
    ["J0831",645,0,[37.85182,-100.6103],[37.85003,-100.61033],543832]);
  assert.deepEqual(sites.find(row => row[0] === "L027"), ["L027","long","KS-23 · 25712",
    "DEM minus KDOT elevation change -16.066 ft over 587.3 ft. Same start at 320.5 ft gave +0.051 ft.",
    [[37.7959,-100.34982],[37.79751,-100.34963]]]);
});

test("released safety map embeds the exact public terrain snapshot", () => {
  const page = read("../safety/index.html");
  const data = JSON.parse(page.split('id="snapshot">')[1].split("</script>")[0]);
  assert.ok(data.terrain, "Regenerate the safety release with node build.mjs --release");
  assert.deepEqual(data.terrain, terrain);
});
