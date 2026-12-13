// Pinned Census vintage and FIPS; metadata-only analysis, not legal ROW.
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {discoverTerrain} from "./terrain-catalog.mjs";
export const countySource = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2026/MapServer/82/query";
const sha256 = s => createHash("sha256").update(s).digest("hex");
const validBox = b => Array.isArray(b) && b.length===4 && b.every(Number.isFinite) && b[0]<b[2] && b[1]<b[3];
export function countyBounds(body) {
  if (body?.type !== "FeatureCollection" || body.features?.length !== 1 || body.error ||
      body.exceededTransferLimit || (body.crs && !/4326|CRS84/i.test(body.crs?.properties?.name??"")))
    throw Error("Unexpected Census response");
  const f = body.features[0], p=f?.properties;
  if (p?.GEOID !== "20069" || p.STATE !== "20" || p.COUNTY !== "069" ||
      !["Gray","Gray County"].includes(p.NAME)) throw Error("Wrong county identity");
  const g=f.geometry;
  const polygons = g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : null;
  if (!Array.isArray(polygons) || !polygons.length) throw Error("Missing polygon");
  const b=[Infinity,Infinity,-Infinity,-Infinity];
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || !polygon.length) throw Error("Missing rings");
    for(const ring of polygon) {
      if (!Array.isArray(ring) || ring.length<4) throw Error("Invalid ring");
      for(const pt of ring) {
        if(!Array.isArray(pt)||pt.length!==2||!pt.every(Number.isFinite) ||
           pt[0]<-101||pt[0]>-99||pt[1]<37||pt[1]>39) throw Error("Unexpected county position");
        b[0]=Math.min(b[0],pt[0]); b[1]=Math.min(b[1],pt[1]);
        b[2]=Math.max(b[2],pt[0]); b[3]=Math.max(b[3],pt[1]);
      }
      if(ring[0][0]!==ring.at(-1)[0]||ring[0][1]!==ring.at(-1)[1]) throw Error("Unclosed ring");
    }
  }
  if(!validBox(b)||b[2]-b[0]<0.1||b[3]-b[1]<0.1) throw Error("Implausible county extent");
  return b;
}
// The union of catalog rectangles is only an optimistic footprint test.
// Degree-area is a dimensionless coverage proxy, not physical area.
export function rectangleCoverage(bbox, boxes) {
  if(!validBox(bbox)||!Array.isArray(boxes)||!boxes.every(validBox)) throw Error("Invalid coverage rectangles");
  const clips=boxes.map(b=>[Math.max(b[0],bbox[0]),Math.max(b[1],bbox[1]),Math.min(b[2],bbox[2]),Math.min(b[3],bbox[3])]).filter(validBox);
  const xs=[...new Set([bbox[0],bbox[2],...clips.flatMap(b=>[b[0],b[2]])])].sort((a,b)=>a-b);
  let covered=0, gaps=0;
  for(let i=1;i<xs.length;i++){
    const a=xs[i-1], b=xs[i];
    const intervals=clips.filter(c=>c[0]<=a&&c[2]>=b).map(c=>[c[1],c[3]]).sort((a,b)=>a[0]-b[0]);
    let end=bbox[1], height=0;
    for(const [lo,hi] of intervals){
      if(lo>end) gaps++;
      height+=Math.max(0,hi-Math.max(lo,end));
      end=Math.max(end,hi);
    }
    if(end<bbox[3]) gaps++;
    covered+=(b-a)*height;
  }
  return {rectangleFraction:Math.min(1,covered/((bbox[2]-bbox[0])*(bbox[3]-bbox[1]))),rectangleGaps:gaps,
    boundingRectanglesCoverQuery:gaps===0,rasterCoverageVerified:false};
}
export async function countyInventory({fetcher=fetch}={}) {
  const url=new URL(countySource);
  url.search=new URLSearchParams({where:"GEOID = '20069'",outFields:"GEOID,STATE,COUNTY,NAME",returnGeometry:"true",outSR:"4326",f:"geojson"});
  const response=await fetcher(url,{redirect:"error",signal:AbortSignal.timeout(30000)});
  if(!response.ok) throw Error("Census HTTP "+response.status);
  const raw=await response.text();
  const boundary=JSON.parse(raw);
  const b=countyBounds(boundary);
  // Conservative angular acquisition margin, not a surveyed buffer or exact metre distance.
  const margin=0.02;
  const query=[b[0]-margin,b[1]-margin,b[2]+margin,b[3]+margin];
  const catalog=await discoverTerrain({bbox:query,fetcher});
  return {...catalog,queryExtentStatus:"census-2026-county-bbox-plus-angular-margin",
    countyBoundary:{source:url.href,vintage:"2026-01-01",sha256:sha256(raw),bounds:b,geojson:boundary},
    marginDegrees:margin,coverageScreen:rectangleCoverage(query,catalog.products.map(p=>p.bounds)),
    retrievedAt:new Date().toISOString()};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  console.log(JSON.stringify(await countyInventory(),null,2));
}
