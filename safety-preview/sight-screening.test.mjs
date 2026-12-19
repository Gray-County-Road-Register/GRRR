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
test("decimal tangencies and both tolerance limits straddle zero", () => {
  for (const [eyeZ, targetZ, d, surface, clearanceToleranceM] of [
    [850, 850.1, 6, 850.06, 0],
    [850, 850.14, 5, 850.07, 0],
    [850, 850, 5, 849.9, 0.1],
    [850, 850, 5, 850.1, 0.1],
    [-850, -850.1, 6, -850.06, 0]
  ]) {
    const r = ray([sample(d, surface)], {eyeZ, targetZ, maxGapM:6, clearanceToleranceM});
    assert.equal(r.status, "indeterminate");
    assert.ok(r.worstSampleClearanceLowerM <= 0 && r.worstSampleClearanceUpperM >= 0);
  }
});
test("resolvable small clearances retain their sign", () => {
  const opts = {eyeZ:850, targetZ:850.14, maxGapM:5};
  assert.equal(ray([sample(5, 850.07 - 1e-8)], opts).status, "screened-clear");
  assert.equal(ray([sample(5, 850.07 + 1e-8)], opts).status, "blocked");
});
test("overflow never reports a finite-input ray as clear or blocked", () => {
  assert.throws(() => ray([sample(5,10)], {eyeZ:-1e308, targetZ:1e308, maxGapM:5}), RangeError);
  assert.throws(() => ray([sample(5,-1e308)], {eyeZ:1e308, targetZ:1e308, maxGapM:5}), RangeError);
  assert.throws(() => ray([sample(5,1e308)], {maxGapM:5, clearanceToleranceM:1e308}), RangeError);
});
test("gaps include both endpoints and an exact maximum is allowed", () => {
  assert.equal(ray([sample(5,0)], {maxGapM:5}).status, "screened-clear");
  for (const d of [4.999,5.001]) assert.equal(ray([sample(d,0)], {maxGapM:5}).status,"indeterminate");
  for (const d of [0,10]) assert.throws(() => ray([sample(d,0)]), TypeError);
});
