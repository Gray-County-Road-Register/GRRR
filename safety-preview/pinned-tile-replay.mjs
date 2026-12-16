// Explicit retained-source mode for two previously pinned cohorts; not a county inventory.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {buildPlan} from "./terrain-road-coverage.mjs";
const hash=s=>createHash("sha256").update(s).digest("hex");
const args=process.argv.slice(2);
if(args.length!==1) throw Error("Usage: node pinned-tile-replay.mjs ROADS");
const raw=readFileSync(args[0]);
const manifestRaw=readFileSync(new URL("./pinned-tile-replay.json",import.meta.url));
const m=JSON.parse(manifestRaw);
if(m.sourceMode!=="retained-two-product-subset-not-live" || m.artifactId!==16985495335 ||
   m.total!==2 || m.products.length!==2 ||
   m.products.map(p=>p.sourceId).join(",")!=="63e73019d34efa0476ae83d3,63e73027d34efa0476ae83d9" ||
   hash(raw)!==m.roadsSHA256) throw Error("Retained replay source identity changed");
const plan=buildPlan(JSON.parse(raw),m);
// Remove misleading county-wide gap/coverage summary for a two-product subset.
// The existing Python selector independently checks both complete frozen selections.
delete plan.summary;
console.log(JSON.stringify({...plan,sourceMode:m.sourceMode,sourceHashes:{
  roadsSha256:hash(raw),retainedSubsetSha256:hash(manifestRaw),
  originalCatalogSha256:m.originalCatalogSHA256,originalPlanSha256:m.originalPlanSHA256,
  artifactSHA256:m.artifactSHA256},retainedArtifactId:m.artifactId,
  retainedRetrievedAt:m.originalRetrievedAt,liveCatalogChecked:false},null,2));
