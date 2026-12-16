import {deriveIntersections} from "../safety-worker/worker.mjs";
import {distanceToRoad} from "../road-distance.mjs";

const layer = "https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents/FeatureServer/0";
const where = "UPPER(ACC_COUNTY) = 'GRAY'";
const fields = "OBJECTID,ACCIDENT_KEY,ACC_YEAR,ACC_SEVERITY,MOST_SERIOUS_INJURY,ACC_COUNTY";
const classes = new Map([
  ["FATAL/F", "fatal"], ["INJURY/D", "serious"], ["INJURY/I", "other"],
  ["INJURY/P", "other"], ["PROPERTY DAMAGE ONLY/N", "damage"], ["PROPERTY DAMAGE ONLY/U", "damage"]
]);

// Evidence is transient and keyed by object identity, never added to a published point.
export async function loadCrashes(fetcher = fetch, {evidence, stateOnly = false} = {}) {
  const service = stateOnly ? layer.replace("Accidents/FeatureServer", "Accidents_State/MapServer") : layer;
  const requested = evidence ? fields + ",ACC_MONTH_NUMBER,ACC_DAY_OF_MONTH,ACC_HOUR,WORK_ZONE_ACCS,STATE_SYSTEM_IND" : fields;
  async function query(options) {
    const url = new URL(service + "/query");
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
    const data = await query({objectIds: batch.join(","), outFields: requested, returnGeometry: true, outSR: 4326});
    if (data.spatialReference?.wkid !== 4326) throw Error("Unexpected coordinate system");
    // Stabilize the assignment of otherwise identical public display rows within each page.
    if (evidence) data.features.sort((a,b)=>a.attributes.OBJECTID-b.attributes.OBJECTID);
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
      const point = {year: Number(a.ACC_YEAR), severity, lat: +y.toFixed(3), lng: +x.toFixed(3)};
      if (evidence) {
        if (!["Y","N"].includes(a.STATE_SYSTEM_IND) || (stateOnly && a.STATE_SYSTEM_IND !== "Y") ||
            ![0,1].includes(a.WORK_ZONE_ACCS)) throw Error("Unknown KDOT work-zone or system code");
        if (!Object.hasOwn(a,"ACC_MONTH_NUMBER") || !Object.hasOwn(a,"ACC_DAY_OF_MONTH"))
          throw Error("Missing KDOT date fields");
        const month = a.ACC_MONTH_NUMBER, date = a.ACC_DAY_OF_MONTH;
        let day = null;
        if (month != null && date != null) {
          day = [a.ACC_YEAR, String(month).padStart(2,"0"), String(date).padStart(2,"0")].join("-");
          if (!Number.isInteger(month) || !Number.isInteger(date) ||
              new Date(Date.UTC(point.year,month-1,date)).toISOString().slice(0,10) !== day)
            throw Error("Invalid crash calendar date");
        }
        const hour = String(a.ACC_HOUR ?? "").trim();
        const shift = /^([01]?\d|2[0-3])$/.test(hour) ? Math.floor(+hour/6) : null;
        evidence.set(point, {day, shift, x, y, state:a.STATE_SYSTEM_IND === "Y", flagged:a.WORK_ZONE_ACCS === 1});
      }
      crashes.push(point);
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
  let best = Infinity, nearest;
  for (const [index, road] of roads.entries()) {
    const distance = distanceToRoad(road, point.lat, point.lng);
    if (distance < best) {
      best = distance;
      nearest = index;
    }
  }
  return {road: roads[nearest].properties.name, segment: best <= 100 ? nearest : null, distance: Math.round(best)};
}

export async function publishedObservations(collection, config, fetcher = fetch) {
  const segments = new Map();
  for (const [index, feature] of collection.features.entries()) {
    const id = feature.properties.NGSEGID?.trim();
    if (!id || segments.has("ng911:" + id)) throw Error("Ambiguous road segment");
    segments.set("ng911:" + id, index);
  }
  const observations = [];
  const seen = new Set();
  const url = new URL("/rest/v1/grrr_published", config.url);
  url.search = new URLSearchParams({
    select: "id,segment_id,observed_on,category,condition,description",
    order: "id.asc", limit: "500"
  });
  for (;;) {
    const response = await fetcher(url, {
      headers: {apikey: config.publishableKey}, redirect: "error", signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw Error("Public observations unavailable");
    const rows = await response.json();
    if (!Array.isArray(rows)) throw Error("Invalid public observation page");
    if (!rows.length) break;
    for (const row of rows) {
      if (!row.id || seen.has(row.id)) throw Error("Invalid observation ID");
      seen.add(row.id);
      const segment = segments.get(row.segment_id);
      if (segment === undefined) continue;
      observations.push({segment, date: row.observed_on, category: row.category,
        condition: row.condition, description: row.description});
    }
    url.searchParams.set("id", "gt." + rows.at(-1).id);
  }
  return observations.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
