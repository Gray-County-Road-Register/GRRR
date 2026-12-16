// Read-only catalog discovery. No downloads or production writes.
import {pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
const endpoint = "https://tnmaccess.nationalmap.gov/api/v1/products";
export const dataset = "Digital Elevation Model (DEM) 1 meter";
// Existing safety-preview buffered road extent, not a verified county boundary.
export const provisionalBbox = Object.freeze([-100.70, 37.44, -100.18, 38.04]);
const pageSize = 100;
const cap = 10000;
function validBox(b) {
  return Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) &&
    b[0] >= -180 && b[2] <= 180 && b[1] >= -90 && b[3] <= 90 &&
    b[0] < b[2] && b[1] < b[3];
}
function httpsUrl(value) {
  if (typeof value !== "string") throw Error("Missing product URL");
  const u = new URL(value);
  if (u.protocol !== "https:" || u.username || u.password) throw Error("Invalid product URL");
  return u.href;
}
// One bounded retry of the same page on an explicit gateway timeout only.
// Do not retry throttling, validation failures, or silently substitute a cached catalog.
async function fetchPage(url, fetcher, wait) {
  const request = () => fetcher(url, {redirect: "error", signal: AbortSignal.timeout(30000)});
  let r = await request();
  if (r.status === 504 && !r.ok) {
    if (r.body) await r.body.cancel();
    console.error("TNM HTTP 504; retrying offset " + url.searchParams.get("offset") + " once");
    await wait(2000);
    r = await request();
  }
  if (!r.ok) throw Error("TNM HTTP " + r.status);
  return r;
}
export async function discoverTerrain({bbox = provisionalBbox, fetcher = fetch, wait = sleep} = {}) {
  if (!validBox(bbox)) throw Error("Invalid WGS84 query bounds");
  const products = [];
  const ids = new Set();
  const urls = new Set();
  let total = null;
  do {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({datasets: dataset, bbox: bbox.join(","),
      max: String(pageSize), offset: String(products.length)});
    const r = await fetchPage(url, fetcher, wait);
    const body = await r.json();
    if (!body || (body.errors && (!Array.isArray(body.errors) || body.errors.length)) ||
        !Number.isSafeInteger(body.total) || body.total < 0 || body.total > cap ||
        !Array.isArray(body.items) || body.items.length > pageSize ||
        (total !== null && total !== body.total)) throw Error("Invalid or changing TNM inventory");
    total = body.total;
    if (products.length + body.items.length > total ||
        (!body.items.length && products.length < total)) throw Error("Incomplete TNM inventory");
    for (const item of body.items) {
      const id = item?.sourceId;
      const title = item?.title;
      const downloadURL = httpsUrl(item?.downloadURL);
      const box = item?.boundingBox;
      const bounds = box && [box.minX, box.minY, box.maxX, box.maxY];
      if (typeof id !== "string" || !id.trim() || ids.has(id) ||
          typeof title !== "string" || !title.trim() || urls.has(downloadURL) ||
          !validBox(bounds) || bounds[0] > bbox[2] || bounds[2] < bbox[0] ||
          bounds[1] > bbox[3] || bounds[3] < bbox[1]) throw Error("Invalid or duplicate TNM product");
      ids.add(id); urls.add(downloadURL);
      products.push({sourceId: id, title, downloadURL, bounds,
        metadataURL: item.metaUrl ? httpsUrl(item.metaUrl) : null,
        publicationDate: item.publicationDate ?? null,
        lastUpdated: item.lastUpdated ?? null,
        sizeInBytes: Number.isSafeInteger(item.sizeInBytes) && item.sizeInBytes >= 0 ? item.sizeInBytes : null,
        format: item.format ?? null});
    }
  } while (products.length < total);
  return {schemaVersion: 1, countyFips: "20069", source: endpoint, dataset,
    queryBbox: [...bbox], queryExtentStatus: "provisional-road-extent",
    catalogStatus: "candidate-inventory-only", coverageVerified: false,
    acquisitionDatesVerified: false, rasterDownloads: 0, total,
    products: products.sort((a,b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0)};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const inventory = await discoverTerrain();
  console.log(JSON.stringify({...inventory, retrievedAt: new Date().toISOString()}, null, 2));
}
