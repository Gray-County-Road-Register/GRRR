import {deriveIntersections} from "../safety-worker/worker.mjs";
import {distanceToRoad} from "../road-distance.mjs";

const layer = "https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents/FeatureServer/0";
const where = "UPPER(ACC_COUNTY) = 'GRAY'";
const fields = "OBJECTID,ACCIDENT_KEY,ACC_YEAR,ACC_SEVERITY,MOST_SERIOUS_INJURY,ACC_COUNTY";
const classes = new Map([
  ["FATAL/F", "fatal"], ["INJURY/D", "serious"], ["INJURY/I", "other"],
  ["INJURY/P", "other"], ["PROPERTY DAMAGE ONLY/N", "damage"], ["PROPERTY DAMAGE ONLY/U", "damage"]
]);

export async function loadCrashes(fetcher = fetch) {
  async function query(options) {
    const url = new URL(layer + "/query");
    url.search = new URLSearchParams({f: "json", where, ...options});
    const response = await fetcher(url, {redirect: "error", signal: AbortSignal.timeout(30000)});
    if (!response.ok) throw Error("KDOT request failed " + response.status);
    const data = await response.json();
    if (data.error || data.exceededTransferLimit) throw Error("Incomplete KDOT response");
    return data;
  }
  async function inventory() {
    const {count} = await query({returnCountOnly: true});
    const {objectIds} = await query({returnIdsOnly: true});
    if (!Number.isSafeInteger(count) || count < 1 || count > 25000 ||
        !Array.isArray(objectIds) || objectIds.length !== count ||
        !objectIds.every(Number.isSafeInteger) || new Set(objectIds).size !== count) {
      throw Error("Invalid KDOT inventory");
    }
    return objectIds.sort((a, b) => a - b);
  }

  const ids = await inventory();
  const keys = new Set();
  const crashes = [];
  let missing = 0, outside = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const pending = new Set(batch);
    const data = await query({objectIds: batch.join(","), outFields: fields, returnGeometry: true, outSR: 4326});
    if (data.spatialReference?.wkid !== 4326) throw Error("Unexpected coordinate system");
    for (const {attributes: a, geometry} of data.features) {
      const key = String(a.ACCIDENT_KEY ?? "").trim();
      const severity = classes.get(a.ACC_SEVERITY + "/" + a.MOST_SERIOUS_INJURY);
      if (!pending.delete(a.OBJECTID) || !key || keys.has(key) || !severity ||
          a.ACC_COUNTY?.toUpperCase() !== "GRAY" || !/^20\d\d$/.test(a.ACC_YEAR)) {
        throw Error("Invalid or duplicate KDOT crash");
      }
      keys.add(key);
      if (geometry == null) {
        missing++;
        continue;
      }
      const {x, y} = geometry;
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error("Invalid point");
      // Public road extent plus a buffer for border roads. This is a review screen, not a county polygon.
      if (x < -100.70 || x > -100.18 || y < 37.44 || y > 38.04) {
        outside++;
        continue;
      }
      crashes.push({year: Number(a.ACC_YEAR), severity, lat: +y.toFixed(3), lng: +x.toFixed(3)});
    }
    if (pending.size) throw Error("Missing KDOT features");
  }
  const finalIds = await inventory();
  if (ids.join() !== finalIds.join()) throw Error("KDOT inventory changed");
  return {crashes, total: ids.length, missing, outside};
}

export function mapRoads(collection) {
  const junctions = deriveIntersections(collection).features.map(({geometry, properties}) => ({
    lat: geometry.coordinates[1], lng: geometry.coordinates[0],
    legs: properties.leg_count,
    name: [...new Set(properties.legs.map(leg => leg.label || "Unnamed road"))].join(" / ")
  }));
  const roads = collection.features.map(({geometry, properties}) => ({
    type: "Feature", geometry,
    properties: {name: properties.LABEL || properties.RD || "Unnamed road"}
  }));
  return {junctions, roads};
}

export function nearestRoad(roads, point) {
  let best = Infinity, name;
  for (const road of roads) {
    const distance = distanceToRoad(road, point.lat, point.lng);
    if (distance < best) {
      best = distance;
      name = road.properties.name;
    }
  }
  return name;
}
