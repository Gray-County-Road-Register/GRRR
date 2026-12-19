import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepare} from "./prepare.mjs";
const load = path => readFileSync(new URL(path,import.meta.url),"utf8").trimEnd();
const raw = load("../release.json"), roads = load("../../data/gray-roads.geojson");
const meta = JSON.parse(load("../../data/gray-roads-manifest.json"));

test("reuse the complete weekly snapshot, stable IDs and candidate topology", () => {
  const {nodes,release,segments} = prepare(raw,roads,meta);
  assert.equal(release.crashes.length + release.outside + release.missing,release.total);
  assert.equal(nodes.length,955);
  assert.equal(segments.length,1985);
  const ids = new Set(segments.map(s=>s.id));
  for (const n of nodes) for (const leg of n.legs) assert.ok(ids.has(leg.id));
});

test("reject private fields, precise coordinates, mismatched date and modified roads", () => {
  for (const mutation of [r=>r.crashes[0].REPORT_IMAGE_LINK="private",
    r=>r.crashes[0].lat=37.65432,r=>r.driver={},r=>r.checkedAt="bad",r=>r.total++]) {
    const r=JSON.parse(raw);
    mutation(r);
    assert.throws(()=>prepare(JSON.stringify(r),roads,meta));
  }
  assert.throws(()=>prepare(raw,roads+" ",meta), /checksum/);
});
