import {readFile, writeFile, realpath} from "node:fs/promises";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {dirname, resolve, basename, relative, sep} from "node:path";
import {runInNewContext} from "node:vm";
import {loadCrashes, mapRoads, nearestRoad, publishedObservations} from "./data.mjs";
import {buildRoadLabels} from "../road-labels.mjs";

import {validateHighways, addCorridor, summary, align, screen} from "./highways.mjs";
import {loadProjects} from "./projects.mjs";

const dir = dirname(fileURLToPath(import.meta.url));
const release = process.argv[2] === "--release";
const output = release ? resolve(dir, "../safety/index.html") : process.argv[2];
if (!output?.endsWith(".html")) throw Error("Supply an output .html path outside the repository");
const parent = await realpath(dirname(resolve(output)));
const path = resolve(parent, basename(output));
const rel = relative(resolve(dir, ".."), path);
if (!release && !rel.startsWith(".." + sep)) throw Error("Keep generated maps outside the repository");

const read = file => readFile(resolve(dir, file), "utf8");
const vendor = file => read("node_modules/" + file);
const libraries = [
  ["leaflet", "leaflet.js", "LICENSE"],
  ["leaflet.markercluster", "leaflet.markercluster.js", "MIT-LICENCE.txt"],
  ["leaflet.heat", "leaflet-heat.js", "LICENSE"]
];
const scripts = [];
for (const [name, script, license] of libraries) {
  const copyright = await vendor(name + "/" + license);
  const code = await vendor(name + "/dist/" + script);
  scripts.push("/*! " + copyright + " */\n" + code.replace(/^\/\/# sourceMappingURL=.*$/gm, ""));
}
const inlineFunctions = async file => (await read(file)).replace(/^export function /gm, "function ");
scripts.push(
  await read("segments.js"),
  await inlineFunctions("study.mjs"),
  await read("highway-map.js"),
  await inlineFunctions("../terrain/layers.mjs"),
  await read("map.js"),
  release ? (await read("registry.js")).split("function drawThumbnail")[0] +
    "\ncreateSafetyMap(JSON.parse(document.getElementById('snapshot').textContent));" : await read("registry.js")
);
const styles = [
  await vendor("leaflet/dist/leaflet.css"),
  await vendor("leaflet.markercluster/dist/MarkerCluster.css"),
  await read("map.css"),
  await read("../terrain/layers.css")
];
const roadBytes = await readFile(resolve(dir, "../data/gray-roads.geojson"));
const collection = JSON.parse(roadBytes.toString("utf8"));
const {roads, junctions} = mapRoads(collection);
const labels = buildRoadLabels(collection.features);
for (const [i, feature] of collection.features.entries()) {
  const label = labels.get("ng911:" + feature.properties.NGSEGID.trim());
  roads[i].properties.display = label?.display || roads[i].properties.name;
}
const evidence = new WeakMap();
const data = release ? JSON.parse(await read("release.json")) : await loadCrashes(fetch,{evidence});
// Terrain references the original road order and geometry, independently of the weekly crash feed.
data.terrain = JSON.parse(await read("../terrain/screen.json"));
if (data.terrain?.roadSha256 !== createHash("sha256").update(roadBytes).digest("hex")) {
  throw Error("Terrain screen and road snapshot do not match. Rebuild the screen for these roads.");
}
if (!release) {
  const checkedAt = new Date().toISOString();
  data.asOf = checkedAt.slice(0,10);
  data.highways = {...screen(data.crashes,align(data.crashes,data.crashes,evidence),await loadProjects(),data.asOf),checkedAt};
}
validateHighways(data);
addCorridor(data,collection);
for (const point of data.crashes) Object.assign(point, nearestRoad(roads, point));
let template = await read("index.html");
if (release) {
  // Release builds only use sanitized KDOT data and local public roads.
  data.observations = [];
  await writeFile(resolve(dir, "../safety/highways.json"), JSON.stringify(summary(data.highways)));
  const byRoad = Object.create(null);
  for (const point of data.crashes) {
    if (point.segment == null) continue;
    const key = "ng911:" + collection.features[point.segment].properties.NGSEGID.trim();
    (byRoad[key] ??= []).push([point.year, point.severity, point.distance]);
  }
  const years = data.crashes.map(c=>c.year);
  const latest = Math.max(...years);
  const coverage = Math.min(...years) + "–" + latest +
    (latest === Number(data.asOf.slice(0,4)) ? " (partial)" : "");
  await writeFile(resolve(dir, "../safety/by-road.json"), JSON.stringify({...byRoad, coverage, asOf:data.asOf}));
  template = template.replace("Road network ·", "Road safety ·")
    .replace(/<main id="registry">[\s\S]*?<main id="safety-view" hidden>/, '<main id="safety-view">')
    .replace('href="#roads-view" hidden', 'href="../#explore"')
    .replace('<span class="preview">Local preview</span>',
      '<a id="simulator-link" href="simulator/" aria-label="Open the sight distance simulator"><span>Sight Distance </span>Simulator →</a>')
    .replace("Published GRRR observations match by segment ID and include all dates.",
      "See the road registry for current published observations.");
} else {
  const context = {window: {}};
  runInNewContext(await read("../config.js"), context);
  data.observations = await publishedObservations(collection, context.window.GRRR_CONFIG);
}
const snapshot = JSON.stringify({roads, junctions, asOf: new Date().toISOString().slice(0, 10), ...data})
  .replaceAll("<", "\\u003c");
const html = template
  .replace("/* STYLES */", () => styles.join("\n"))
  .replace("SNAPSHOT", () => snapshot)
  .replace("/* SCRIPTS */", () => scripts.join("\n;\n"));
await writeFile(path, html, {flag: release ? "w" : "wx"});
console.log("Created", path, data.crashes.length, "mapped crashes and", junctions.length, "candidates");
