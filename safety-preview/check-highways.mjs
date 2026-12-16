const base='https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/';
async function get(service,params) {
 const url=base+service+'/query?'+new URLSearchParams({f:'json',...params});
 const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(110000)});
 if(!r.ok)throw Error('HTTP '+r.status);
 const d=await r.json();if(d.objectIds){console.log("inventory",d.objectIds.length);return d.objectIds}if(d.error)throw Error(JSON.stringify(d.error));
 console.log('count',d.features.length,'truncated',!!d.exceededTransferLimit);
 return d.features;
}
import {loadProjects} from './projects.mjs';
import {readFileSync} from 'node:fs';
const data = JSON.parse(readFileSync("safety-preview/release.json"));
const state = await get("Accidents_State/MapServer/0",{where:"UPPER(ACC_COUNTY) = 'GRAY'",outFields:"ACC_YEAR,ACC_SEVERITY,MOST_SERIOUS_INJURY,STATE_SYSTEM_IND,WORK_ZONE_ACCS",returnGeometry:true,outSR:4326});
const counts = new Map();
const key = p=>[p.year,p.lat,p.lng,p.severity].join('/');
for(const c of data.crashes)counts.set(key(c),(counts.get(key(c))||0)+1);
let missing=0,out=0,bad=0;
for(const {attributes:a,geometry:g} of state) {
 if(!g){missing++;continue}
 if(g.x< -100.70 ||g.x> -100.18 || g.y<37.44 ||g.y>38.04){out++;continue}
 const k=key({year:a.ACC_YEAR,lat:+g.y.toFixed(3),lng:+g.x.toFixed(3),severity:({N:"damage",U:"damage",F:"fatal",D:"serious",I:"other",P:"other"})[a.MOST_SERIOUS_INJURY]});
 if(!counts.get(k)){bad++; continue}
 counts.set(k,counts.get(k)-1);
}
console.log({missing,out,bad});
const rows=await get('Projects_KHUB/MapServer/2',{where:"d_proj_full_num IN ('KA-2383-01','KA-4454-01')",outFields:'d_proj_full_num,RouteID,FromMeasure,ToMeasure',returnGeometry:true,outSR:4326,geometryPrecision:6});
for(const {attributes:a,geometry:g} of rows)console.log('LIMITS',JSON.stringify(a),g?.paths?.map(p=>[p[0],p.at(-1)]));
const projects=await loadProjects();
for(const p of projects)console.log("REVIEW",JSON.stringify(p));
