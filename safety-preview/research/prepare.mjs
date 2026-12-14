// Read the same sanitized snapshot and topology as the public safety map.
// Only the local Python process consumes this intermediate object.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {validate} from "../refresh.mjs";
import {deriveIntersections} from "../../safety-worker/worker.mjs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").trimEnd();
const digest = text => createHash("sha256").update(text).digest("hex");

export function prepare(raw, roadsText, roadsMeta) {
  const release = JSON.parse(raw);
  if (Object.keys(release).sort().join() !== "asOf,checkedAt,crashes,missing,outside,total" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(release.asOf) ||
      !release.checkedAt.startsWith(release.asOf+"T") ||
      new Date(release.checkedAt).toISOString() !== release.checkedAt) {
    throw Error("Unexpected snapshot schema or timestamp");
  }
  validate(release, release, release.asOf);
  const roads = JSON.parse(roadsText);
  if (digest(roadsText) !== roadsMeta.sha256 || roads.type !== "FeatureCollection" ||
      !roads.features.length || roads.features.length !== roadsMeta.sourceFeatureCount) {
    throw Error("Road inventory or checksum changed");
  }
  const seen = new Set();
  const segments = roads.features.map(({geometry:g, properties:p}) => {
    const id = p.NGSEGID?.trim();
    const parts = g.type === "LineString" ? [g.coordinates] : g.coordinates;
    if (!id || seen.has(id) || !["LineString","MultiLineString"].includes(g.type) ||
        !parts.length || !parts.every(line => line.length > 1 && line.every(([x,y]) =>
          Number.isFinite(x) && Number.isFinite(y) && x > -101 && x < -99.9 && y > 37.3 && y < 38.1))) {
      throw Error("Invalid or duplicate NG911 segment");
    }
    seen.add(id);
    return {id:"ng911:"+id, parts};
  });
  const nodes = deriveIntersections(roads).features.map(({id, geometry, properties:p}) => ({
    id, xy:geometry.coordinates, grade:p.grade_status,
    legs:p.legs.map(({segment,part,end}) => ({id:"ng911:"+segment.trim(),part,end}))
  }));
  if (!nodes.length || new Set(nodes.map(n=>n.id)).size !== nodes.length) {
    throw Error("Missing or duplicate junctions");
  }
  return {release, segments, nodes, source:{
    checkedAt:release.checkedAt, releaseSHA256:digest(raw), roadsSHA256:roadsMeta.sha256,
    roadItem:roadsMeta.itemId, roadsExtracted:roadsMeta.extractedAt
  }};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(JSON.stringify(prepare(read("../release.json"),
    read("../../data/gray-roads.geojson"), JSON.parse(read("../../data/gray-roads-manifest.json")))));
}
