// Download a pinned regional PLSS snapshot, compute midpoint references locally.
// No legal-boundary determination; retain all mapped quarter candidates near boundary.
import fs from 'node:fs';
import crypto from 'node:crypto';
const source='https://gis.blm.gov/natlplss/rest/services/Cadastral/BLM_Natl_PLSS_CadNSDI_NAD83/MapServer/3';
const roads=JSON.parse(fs.readFileSync('data/gray-roads.geojson','utf8')).features;
const all=roads.flatMap(r=>(r.geometry.type==='LineString'?[r.geometry.coordinates]:r.geometry.coordinates).flat());
const bbox=[Math.min(...all.map(p=>p[0]))-.001,Math.min(...all.map(p=>p[1]))-.001,Math.max(...all.map(p=>p[0]))+.001,Math.max(...all.map(p=>p[1]))+.001];
async function fetchJson(url,params){const r=await fetch(url+'?'+new URLSearchParams(params),{signal:AbortSignal.timeout(90000),redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status);const d=await r.json();if(d.error)throw Error(JSON.stringify(d.error));return d;}
const fields='OBJECTID,STATEABBR,PRINMERCD,TWNSHPNO,TWNSHPDIR,TWNSHPFRAC,RANGENO,RANGEDIR,RANGEFRAC,FRSTDIVNO,FRSTDIVTXT,QSEC';
const meta=await fetchJson(source,{f:'json'});if(meta.geometryType!=='esriGeometryPolygon'||fields.split(',').some(f=>!meta.fields.some(x=>x.name===f)))throw Error('Unexpected PLSS source schema');
const q={where:"STATEABBR = 'KS'",geometry:bbox.join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',f:'json'};
const ids=await fetchJson(source+'/query',{...q,returnIdsOnly:'true'});
const oids=[...new Set(ids.objectIds||[])].sort((a,b)=>a-b);if(oids.length<1000||oids.length>50000)throw Error('Unexpected regional feature count '+oids.length);
const features=[];for(let i=0;i<oids.length;i+=250){const batch=oids.slice(i,i+250);const g=await fetchJson(source+'/query',{objectIds:batch.join(','),outFields:fields,returnGeometry:'true',outSR:'4326',f:'geojson'});if(g.type!=='FeatureCollection'||g.features.length!==batch.length)throw Error('Incomplete PLSS batch');const got=new Set(g.features.map(f=>Number(f.properties.OBJECTID)));if(batch.some(id=>!got.has(id)))throw Error('PLSS IDs mismatch');features.push(...g.features);}
console.log('Acquired '+features.length+' PLSS polygons');
const norm=v=>String(v??'').trim().toUpperCase();
const key=p=>{const t=norm(p.TWNSHPNO),r=norm(p.RANGENO),s=norm(p.FRSTDIVNO),td=norm(p.TWNSHPDIR),rd=norm(p.RANGEDIR),q=norm(p.QSEC);if(!/^\d+$/.test(t)||!/^\d+$/.test(r)||!/^\d+$/.test(s)||Number(s)<1||Number(s)>36||td!=='S'||rd!=='W'||!['NE','NW','SE','SW'].includes(q)||!['','0'].includes(norm(p.TWNSHPFRAC))||!['','0'].includes(norm(p.RANGEFRAC)))return null;return {t:Number(t),r:Number(r),s:Number(s),q};};
const cell=.01,grid=new Map();const index=p=>Math.floor(p/cell);
for(const f of features){const legal=key(f.properties);if(!legal)continue;const polys=f.geometry?.type==='Polygon'?[f.geometry.coordinates]:f.geometry?.type==='MultiPolygon'?f.geometry.coordinates:[];for(const poly of polys){const pts=poly.flat();if(!pts.length)continue;const x=pts.map(p=>p[0]),y=pts.map(p=>p[1]);for(let a=index(Math.min(...x)-.0002);a<=index(Math.max(...x)+.0002);a++)for(let b=index(Math.min(...y)-.0002);b<=index(Math.max(...y)+.0002);b++){const k=a+','+b;if(!grid.has(k))grid.set(k,[]);grid.get(k).push({poly,legal});}}}
function inRing(p,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;}
function nearRing(p,ring){const sx=111320*Math.cos(p[1]*Math.PI/180),sy=111320;for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length],ax=(a[0]-p[0])*sx,ay=(a[1]-p[1])*sy,dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*sy,t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1)));if(Math.hypot(ax+t*dx,ay+t*dy)<=10)return true;}return false;}
function midpoint(r){const ls=r.geometry.type==='LineString'?[r.geometry.coordinates]:r.geometry.coordinates,edges=[];let total=0;for(const l of ls)for(let i=1;i<l.length;i++){const a=l[i-1],b=l[i],len=Math.hypot((a[0]-b[0])*Math.cos((a[1]+b[1])*Math.PI/360),a[1]-b[1]);if(len>0){edges.push({a,b,len});total+=len;}}let remaining=total/2;for(const {a,b,len} of edges){if(remaining<=len){const t=remaining/len;return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];}remaining-=len;}return null;}
const labels={};let misses=0;for(const r of roads){const p=midpoint(r);if(!p){misses++;continue;}const candidates=new Map();for(const {poly,legal} of grid.get(index(p[0])+','+index(p[1]))||[]){if((inRing(p,poly[0])&&!poly.slice(1).some(r=>inRing(p,r)))||poly.some(r=>nearRing(p,r)))candidates.set(JSON.stringify(legal),legal);}
const refs=[...candidates.values()].sort((a,b)=>a.t-b.t||a.r-b.r||a.s-b.s||a.q.localeCompare(b.q));if(!refs.length){misses++;continue;}labels['ng911:'+r.properties.NGSEGID]={refs,point:p.map(x=>Number(x.toFixed(6)))};}
const matched=Object.keys(labels).length;if(matched<roads.length*.95)throw Error('Insufficient PLSS coverage '+matched+'/'+roads.length+'; quarter field samples '+JSON.stringify([...new Set(features.slice(0,1000).map(f=>f.properties.QSEC))]));
const roadSha=crypto.createHash('sha256').update(fs.readFileSync('data/gray-roads.geojson')).digest('hex');
fs.writeFileSync('data/road-plss.json',JSON.stringify({source,sourceItem:meta.serviceItemId||null,acquired:new Date().toISOString(),sourceFeatures:features.length,roadSha,matched,misses,method:'Road length midpoint; mapped quarter polygons containing midpoint or within 10 m of polygon boundary. Not legal survey.',labels}));
console.log('PLSS match '+matched+'/'+roads.length+'; unmatched '+misses);
