// Screening-only straight-ray kernel. Distances and elevations are metres.
// Caller must supply terrain/obstacle bounds sampled in a common projected CRS
// and vertical datum, with separately established endpoint elevations and cell/feature intersections.
// No claim of surveyed clearance or design compliance is made.
export function screenRay({lengthM, eyeZ, targetZ, samples, maxGapM, clearanceToleranceM = 0}) {
  const finite = Number.isFinite;
  if (![lengthM, eyeZ, targetZ, maxGapM, clearanceToleranceM].every(finite) ||
      lengthM <= 0 || maxGapM <= 0 || clearanceToleranceM < 0 || !Array.isArray(samples)) {
    throw new TypeError("Invalid ray geometry or tolerance");
  }
  let previous = 0, unknown = false, blocked = false;
  let worstLower = Infinity, worstUpper = Infinity, known = 0;
  for (const sample of samples) {
    if (!sample || !finite(sample.distanceM) ||
        sample.distanceM <= previous || sample.distanceM >= lengthM) {
      throw new TypeError("Interior samples must be strictly increasing and within ray");
    }
    const d = sample.distanceM;
    if (d - previous > maxGapM) unknown = true;
    previous = d;
    const {surfaceLowZ, surfaceHighZ} = sample;
    if (!finite(surfaceLowZ) || !finite(surfaceHighZ)) {
      unknown = true;
      continue;
    }
    if (surfaceLowZ > surfaceHighZ) throw new TypeError("Invalid surface bounds");
    const z = eyeZ + (targetZ - eyeZ) * (d / lengthM);
    // Protect both sides of tangency from rounding in the division,
    // interpolation, surface subtraction and tolerance adjustment. Scale
    // by inputs, including the endpoints in case interpolation cancels.
    const roundoff = 16 * Number.EPSILON * Math.max(1, Math.abs(eyeZ),
      Math.abs(targetZ), Math.abs(surfaceHighZ), Math.abs(surfaceLowZ), clearanceToleranceM);
    const low = z - surfaceHighZ - clearanceToleranceM - roundoff;
    const high = z - surfaceLowZ + clearanceToleranceM + roundoff;
    if (![z, low, high].every(finite)) {
      throw new RangeError("Nonfinite ray interpolation or clearance");
    }
    worstLower = Math.min(worstLower, low);
    worstUpper = Math.min(worstUpper, high);
    known++;
    if (high < 0) blocked = true;
    else if (low <= 0) unknown = true;
  }
  if (!known || lengthM - previous > maxGapM) unknown = true;
  return {
    status: blocked ? "blocked" : unknown ? "indeterminate" : "screened-clear",
    hasUncertainty: unknown,
    knownSamples: known,
    worstSampleClearanceLowerM: known ? worstLower : null,
    worstSampleClearanceUpperM: known ? worstUpper : null
  };
}

// Historical FHWA example, not current jurisdictional design criteria.
// Level grade, stop-controlled minor road, passenger car left turn,
// two-lane undivided major road without turn lanes.
const reference = Object.freeze({
  25: [155, 280], 30: [200, 335], 35: [250, 390],
  40: [305, 445], 45: [360, 500], 50: [425, 555],
  55: [495, 610], 60: [570, 665], 65: [645, 720]
});
export function exampleLevelGradeDistances(speedMph) {
  if (typeof speedMph !== "number" || !Object.hasOwn(reference, speedMph)) {
    throw new RangeError("Speed not in published example table");
  }
  const [ssdFt, isdFt] = reference[speedMph];
  return {ssdFt, isdFt, reference: "FHWA local rural intersection safety manual, Table 3 (2004 AASHTO example)"};
}
