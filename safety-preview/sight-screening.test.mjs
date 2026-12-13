import test from "node:test";
import assert from "node:assert/strict";
import {screenRay, exampleLevelGradeDistances} from "./sight-screening.mjs";
const sample = (distanceM, surfaceLowZ, surfaceHighZ = surfaceLowZ) =>
  ({distanceM, surfaceLowZ, surfaceHighZ});
const ray = (samples, other = {}) => screenRay({
  lengthM: 10, eyeZ: 2, targetZ: 2, maxGapM: 3, samples, ...other
});
const flat = [sample(2, 0), sample(5, 0), sample(8, 0)];
test("flat unobstructed sample profile", () => assert.equal(ray(flat).status, "screened-clear"));
test("crest or opaque obstacle", () => assert.equal(ray([flat[0], sample(5, 3), flat[2]]).status, "blocked"));
test("uncertain obstruction and tangency", () => {
  assert.equal(ray([flat[0], sample(5, 1, 3), flat[2]]).status, "indeterminate");
  assert.equal(ray([flat[0], sample(5, 2), flat[2]]).status, "indeterminate");
});
test("missing terrain or sparse samples cannot clear", () => {
  assert.equal(ray([flat[0], sample(5, null), flat[2]]).status, "indeterminate");
  assert.equal(ray([flat[0], flat[2]]).status, "indeterminate");
  assert.equal(ray([]).status, "indeterminate");
});
test("known blockage survives missing data but reports uncertainty", () => {
  const r = ray([sample(2, null), sample(5, 3), flat[2]]);
  assert.equal(r.status, "blocked"); assert.equal(r.hasUncertainty, true);
});
test("sloped sight ray and tolerance", () => {
  assert.equal(ray([flat[0], sample(5, 1.5), flat[2]], {eyeZ: 1, targetZ: 3, clearanceToleranceM: 0.5}).status, "indeterminate");
});
test("reject malformed geometry and bounds", () => {
  assert.throws(() => ray([flat[1], flat[0]]));
  assert.throws(() => ray([sample(5, 3, 2)]));
  assert.throws(() => ray(flat, {lengthM: 0}));
});
test("published reference cases, not extrapolation", () => {
  assert.equal(exampleLevelGradeDistances(55).isdFt, 610);
  assert.equal(exampleLevelGradeDistances(65).ssdFt, 645);
  assert.throws(() => exampleLevelGradeDistances(57));
});
