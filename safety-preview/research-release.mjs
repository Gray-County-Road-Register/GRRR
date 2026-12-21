// Code-only research input boundary. No acquisition, output files or UI.
// Support the two explicit public release shapes; never pass highway-linked
// time categories, indices, project records or unknown fields to research.
import {createHash} from "node:crypto";
import {validate} from "./refresh.mjs";
import {validateHighways} from "./highways.mjs";

const digest = text => createHash("sha256").update(text, "utf8").digest("hex");
const legacy = "asOf,checkedAt,crashes,missing,outside,total";
const withHighways = "asOf,checkedAt,crashes,highways,missing,outside,total";

export function projectResearchRelease(raw) {
  if (typeof raw !== "string") throw Error("Expected UTF-8 release text");
  const input = JSON.parse(raw);
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("Unexpected snapshot schema");
  const keys = Object.keys(input).sort().join();
  if (keys !== legacy && keys !== withHighways)
    throw Error("Unexpected snapshot schema");
  const {asOf,checkedAt,crashes,missing,outside,total} = input;
  if (typeof asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
      typeof checkedAt !== "string" || !checkedAt.startsWith(asOf+"T") ||
      new Date(checkedAt).toISOString() !== checkedAt || !Array.isArray(crashes))
    throw Error("Unexpected snapshot timestamp or rows");
  validate(input,input,asOf);
  if (keys === withHighways) {
    if (!input.highways || typeof input.highways !== "object" || Array.isArray(input.highways))
      throw Error("Invalid highway extension");
    validateHighways(input);
  }
  // Fixed key order; preserve the row order and multiplicity of the validated
  // rounded public release. Include represented date and totals because
  // annual coverage uses asOf. Exclude retrieval timestamp and highways.
  const projected = {asOf,total,missing,outside,
    crashes:crashes.map(({year,severity,lat,lng})=>({year,severity,lat,lng}))};
  return {release:{...projected,checkedAt}, source:{
    releaseShape:keys === legacy ? "legacy-public-v1" : "public-with-highways-v1",
    checkedAt,
    releaseSHA256:digest(raw),
    crashInputSHA256:digest(JSON.stringify(projected)),
    crashInputDigestVersion:1
  }};
}
