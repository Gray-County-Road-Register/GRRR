import {readFile, writeFile, realpath} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {dirname, resolve, basename, relative, sep} from "node:path";
import {runInNewContext} from "node:vm";
import {loadCrashes, mapRoads, nearestRoad, publishedObservations} from "./data.mjs";
import {buildRoadLabels} from "../road-labels.mjs";

const dir = dirname(fileURLToPath(import.meta.url));
const output = process.argv[2];
if (!output?.endsWith(".html")) throw Error("Supply an output .html path outside the repository");
const parent = await realpath(dirname(resolve(output)));
const path = resolve(parent, basename(output));
const rel = relative(resolve(dir, ".."), path);
if (!rel.startsWith(".." + sep)) throw Error("Keep generated maps outside the repository");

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
scripts.push(await read("segments.js"), await read("map.js"), await read("registry.js"));
const styles = [
  await vendor("leaflet/dist/leaflet.css"),
  await vendor("leaflet.markercluster/dist/MarkerCluster.css"),
  await read("map.css")
];
const collection = JSON.parse(await read("../data/gray-roads.geojson"));
const {roads, junctions} = mapRoads(collection);
const labels = buildRoadLabels(collection.features);
for (const [i, feature] of collection.features.entries()) {
  const label = labels.get("ng911:" + feature.properties.NGSEGID.trim());
  roads[i].properties.display = label?.display || roads[i].properties.name;
}
const data = await loadCrashes();
for (const point of data.crashes) Object.assign(point, nearestRoad(roads, point));
const context = {window: {}};
runInNewContext(await read("../config.js"), context);
data.observations = await publishedObservations(collection, context.window.GRRR_CONFIG);
const snapshot = JSON.stringify({...data, roads, junctions, asOf: new Date().toISOString().slice(0, 10)})
  .replaceAll("<", "\\u003c");
const html = (await read("index.html"))
  .replace("/* STYLES */", () => styles.join("\n"))
  .replace("SNAPSHOT", () => snapshot)
  .replace("/* SCRIPTS */", () => scripts.join("\n;\n"));
await writeFile(path, html, {flag: "wx"});
console.log("Created", path, data.crashes.length, "mapped crashes and", junctions.length, "candidates");
