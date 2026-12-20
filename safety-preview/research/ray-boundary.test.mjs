// Reproduce the independent review of the pinned single-ray kernel (#59).
import test from "node:test";
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

const {screenRay} = await import(process.env.WP2_DIR ?
  pathToFileURL(resolve(process.env.WP2_DIR, "safety-preview/sight-screening.mjs")).href :
  new URL("../sight-screening.mjs", import.meta.url).href);

test("decimal tangencies in both directions and small real differences", () => {
  let ties = 0;
  for (let eye = 85000; eye <= 85010; eye++) {
    for (let target = 85000; target <= 85500; target++) {
      for (let d = 1; d <= 9; d++) {
        // Use integer centimetres to construct an exact decimal tie on a 10 m ray.
        const numerator = eye * (10 - d) + target * d;
        if (numerator % 10 !== 0) continue;
        ties++;
        for (const [a,b,x] of [[eye,target,d],[target,eye,10-d]]) {
          for (const [offset, expected] of [[0,"indeterminate"], [-1e-7,"screened-clear"], [1e-7,"blocked"]]) {
            const z = numerator / 1000 + offset;
            const result = screenRay({lengthM:10, eyeZ:a/100, targetZ:b/100, maxGapM:9,
              samples:[{distanceM:x, surfaceLowZ:z, surfaceHighZ:z}]});
            assert.equal(result.status, expected);
            if (!offset) {
              assert.ok(result.hasUncertainty);
              assert.ok(result.worstSampleClearanceLowerM <= 0 && result.worstSampleClearanceUpperM >= 0);
            }
          }
        }
      }
    }
  }
  assert.equal(ties, 9376);
});
