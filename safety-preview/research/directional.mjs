// Geometry adapter for the #57 ray kernel. Only controlled scenarios may
// run while the county terrain, datum, control and field gates are open.
const finite = Number.isFinite;
const okXY = p => Array.isArray(p) && p.length === 2 && p.every(finite);
const distance = (a,b) => Math.hypot(b[0]-a[0], b[1]-a[1]);
const interpolate = (a,b,t) => a.map((x,i) => x + (b[i]-x)*t);

export function station(path, groundM, gridPerGround) {
  if (!Array.isArray(path) || path.length < 2 || !path.every(okXY) ||
      !finite(groundM) || groundM < 0 || !finite(gridPerGround) || gridPerGround <= 0) {
    throw Error("Invalid directed metric path or scale");
  }
  let remaining = groundM * gridPerGround;
  for (let i=1; i<path.length; i++) {
    const a = path[i-1], b = path[i], length = distance(a,b);
    if (!length) continue;
    if (remaining <= length) return interpolate(a,b,remaining/length);
    remaining -= length;
  }
  return null;
}

export function combineSurface(terrain, heights) {
  // Missing obstacle evidence is not a zero-height scenario.
  if (!terrain || !heights || ![terrain.low,terrain.high,heights.low,heights.high].every(finite)) {
    return {surfaceLowZ:null, surfaceHighZ:null};
  }
  if (terrain.low > terrain.high || heights.low < 0 || heights.low > heights.high) {
    throw Error("Invalid scenario bounds");
  }
  return {surfaceLowZ:terrain.low+heights.low, surfaceHighZ:terrain.high+heights.high};
}

export function sweep(config, kernel) {
  const {kind, scenario, approach, direction, speedMph, observerPath, setbackM, targetPath,
    gridPerGround, eyeHeightM, targetHeightM, targetStepM, maxGapM, toleranceM,
    endpointZ, surfaceAt} = config;
  if (scenario !== "synthetic") {
    return {status:"indeterminate", cause:"field-and-datum-review-required", sampledClearPrefixM:null};
  }
  if (!["SSD","ISD"].includes(kind) || ![35,45,55,65].includes(speedMph) ||
      ![approach,direction].every(s=>typeof s === "string" && s.trim()) ||
      ![eyeHeightM,targetHeightM,targetStepM,maxGapM,gridPerGround].every(n=>finite(n) && n>0) ||
      !finite(toleranceM) || toleranceM < 0 || !finite(setbackM) || setbackM < 0 ||
      (kind === "SSD" && setbackM !== 0)) throw Error("Invalid scenario inputs");
  // SSD path starts at the observer and follows travel. ISD observer path starts
  // at the reference point and goes upstream. Its target path follows the
  // conflicting lane away from the conflict point, in the selected direction.
  const eye = station(kind === "SSD" ? targetPath : observerPath, setbackM, gridPerGround);
  const example = kernel.exampleLevelGradeDistances(speedMph);
  const requestedFt = kind === "SSD" ? example.ssdFt : example.isdFt;
  const requiredM = requestedFt * .3048; // nominal table feet, not survey exchange
  const count = Math.ceil(requiredM / targetStepM);
  if (count > 2048) throw Error("Too many target stations");
  const eyeBase = eye && endpointZ(eye);
  const rows = [];
  let prefix = 0, interrupted = false;
  for (let i=1; i<=count; i++) {
    const stationM = Math.min(i*targetStepM,requiredM);
    const target = station(targetPath,stationM,gridPerGround);
    const targetBase = target && endpointZ(target);
    let result = {status:"indeterminate", hasUncertainty:true, cause:"missing-geometry-or-endpoint"};
    if (eye && target && finite(eyeBase) && finite(targetBase) && distance(eye,target)>0) {
      const lengthM = distance(eye,target)/gridPerGround;
      const divisions = Math.max(2, Math.ceil(lengthM/maxGapM) + 1);
      if (divisions>4096) throw Error("Too many samples");
      const samples = [];
      for (let j=1; j<divisions; j++) {
        const t = j/divisions;
        const s = surfaceAt(interpolate(eye,target,t));
        samples.push({distanceM:t*lengthM, ...combineSurface(s?.terrain,s?.height)});
      }
      result = {...kernel.screenRay({lengthM, eyeZ:eyeBase+eyeHeightM,
        targetZ:targetBase+targetHeightM, samples, maxGapM, clearanceToleranceM:toleranceM}),
        chordM:lengthM};
    }
    if (result.status !== "screened-clear") interrupted = true;
    if (!interrupted) prefix = stationM;
    rows.push({stationM,...result});
  }
  return {approach, direction, kind, scenario, speedMph, reference:example.reference,
    requestedFt, requiredM, sampledClearPrefixM:prefix, rows, continuousSightVerified:false};
}
