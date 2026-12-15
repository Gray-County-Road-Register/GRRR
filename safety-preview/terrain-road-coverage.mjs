// Metadata-only candidate coverage. Coordinates are published longitude/latitude,
// not analysis-grid or surveyed lane coordinates. No elevations are sampled.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
const hash=s=>createHash("sha256").update(s).digest("hex");
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90;
const bbox=b=>Array.isArray(b)&&b.length===4&&point(b.slice(0,2))&&point(b.slice(2))&&b[0]<b[2]&&b[1]<b[3];
// Liang-Barsky in source coordinate space; t is fraction of one line,
// not distance fraction along a projected or geodesic road.
export function clip(a,b,box) {
  if(!point(a)||!point(b)||!bbox(box)||a.every((v,i)=>v===b[i])) throw Error("Invalid line or box");
  let lo=0,hi=1;
  for(let axis=0;axis<2;axis++){
    const d=b[axis]-a[axis];
    if(!d){if(a[axis]<box[axis]||a[axis]>box[axis+2])return null;continue;}
    const t0=(box[axis]-a[axis])/d,t1=(box[axis+2]-a[axis])/d;
    lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
    if(lo>hi)return null;
  }
  return [lo,hi];
}
export function candidateIntervals(a,b,products) {
  const hits=[],touches=[];
  for(const p of products){
    const hit=clip(a,b,p.bounds);
    if(!hit)continue;
    if(hit[0]===hit[1])touches.push({t:hit[0],sourceId:p.sourceId});
    else hits.push({start:hit[0],end:hit[1],sourceId:p.sourceId});
  }
  const cuts=[...new Set([0,1,...hits.flatMap(h=>[h.start,h.end])])].sort((a,b)=>a-b);
  const intervals=[];
  for(let i=1;i<cuts.length;i++){
    const start=cuts[i-1],end=cuts[i];
    const sourceIds=hits.filter(h=>h.start<=start&&h.end>=end).map(h=>h.sourceId).sort();
    intervals.push({start,end,sourceIds,status:sourceIds.length===0?"no-catalog-rectangle":sourceIds.length===1?"one-candidate":"multiple-candidates"});
  }
  return {intervals,touches:touches.sort((x,y)=>x.t-y.t||x.sourceId.localeCompare(y.sourceId))};
}
export function buildPlan(roads,catalog) {
  if(roads?.type!=="FeatureCollection"||!Array.isArray(roads.features)||!roads.features.length||
    catalog?.countyFips!=="20069"||catalog?.catalogStatus!=="candidate-inventory-only"||
    !Array.isArray(catalog.products)||catalog.products.length!==catalog.total||!bbox(catalog.queryBbox))throw Error("Invalid source collection");
  const tileIds=new Set();
  for(const p of catalog.products){
    if(typeof p.sourceId!=="string"||!p.sourceId||tileIds.has(p.sourceId)||!bbox(p.bounds))throw Error("Invalid catalog tile");
    tileIds.add(p.sourceId);
  }
  const seen=new Set(), tilesNeeded=new Set(), segments=[];
  let lineCount=0, gapLines=0, overlapLines=0, outsideQueryLines=0;
  for(const f of roads.features){
    const id=f?.properties?.NGSEGID?.trim(),coords=f?.geometry?.coordinates;
    if(!id||seen.has(id)||f.geometry.type!=="LineString"||!Array.isArray(coords)||coords.length<2||!coords.every(point))throw Error("Invalid road geometry or identity");
    seen.add(id);
    const pieces=[];
    for(let i=1;i<coords.length;i++){
      const a=coords[i-1],b=coords[i];
      if(a.every((v,k)=>v===b[k]))throw Error("Duplicate consecutive road vertex "+id);
      const q=clip(a,b,catalog.queryBbox);
      const inside=q?.[0]===0&&q?.[1]===1;
      const {intervals,touches}=candidateIntervals(a,b,catalog.products);
      const gap=intervals.some(x=>!x.sourceIds.length);
      const overlap=intervals.some(x=>x.sourceIds.length>1);
      for(const r of [...intervals,...touches.map(t=>({sourceIds:[t.sourceId]}))])for(const tile of r.sourceIds)tilesNeeded.add(tile);
      lineCount++;gapLines+=Number(gap);overlapLines+=Number(overlap);outsideQueryLines+=Number(!inside);
      pieces.push({vertexIndex:i-1,startLonLat:a,endLonLat:b,insideCatalogQuery:inside,intervals,touches});
    }
    segments.push({roadId:"ng911:"+id,geometryStatus:"registry-centerline-unverified",pieces,
      hasGap:pieces.some(p=>p.intervals.some(x=>!x.sourceIds.length)),
      hasOverlap:pieces.some(p=>p.intervals.some(x=>x.sourceIds.length>1)),
      outsideQuery:pieces.some(p=>!p.insideCatalogQuery)});
  }
  const needed=catalog.products.filter(p=>tilesNeeded.has(p.sourceId)).sort((a,b)=>a.sourceId.localeCompare(b.sourceId));
  const sizeKnown=needed.every(p=>Number.isSafeInteger(p.sizeInBytes)&&p.sizeInBytes>0);
  return {schemaVersion:1,countyFips:"20069",status:"catalog-rectangle-candidates-only",
    rasterCoverageVerified:false,profileExtractionAuthorized:false,datumVerified:false,
    geometryVerified:false,analysisCRS:"EPSG:6468 (required later, not applied)",sourceCRS:"published geographic coordinates",
    summary:{roads:segments.length,linePieces:lineCount,piecesWithGap:gapLines,piecesWithOverlap:overlapLines,piecesOutsideQuery:outsideQueryLines,
      roadsWithGap:segments.filter(s=>s.hasGap).length,roadsWithOverlap:segments.filter(s=>s.hasOverlap).length,
      roadsOutsideQuery:segments.filter(s=>s.outsideQuery).length,catalogProducts:catalog.total,roadCandidateProducts:needed.length,
      candidateDeclaredBytes:sizeKnown?needed.reduce((n,p)=>n+p.sizeInBytes,0):null},
    candidateProducts:needed,segments};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [roadsPath,catalogPath]=process.argv.slice(2);
  if(!roadsPath||!catalogPath)throw Error("Usage: node terrain-road-coverage.mjs ROADS CATALOG");
  const r=readFileSync(roadsPath,"utf8"),c=readFileSync(catalogPath,"utf8");
  const plan=buildPlan(JSON.parse(r),JSON.parse(c));
  console.log(JSON.stringify({...plan,sourceHashes:{roadsSha256:hash(r),catalogSha256:hash(c)}},null,2));
}
