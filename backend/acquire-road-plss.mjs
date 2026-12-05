// Download a pinned regional PLSS snapshot, compute midpoint references locally.
// No legal-boundary determination; retain all mapped quarter candidates near boundary.
import fs from 'node:fs';
import crypto from 'node:crypto';
const source='https://services1.arcgis.com/q2CglofYX6ACNEeu/arcgis/rest/services/PLSS_Section_Township_Range_QQ_(Quarter_Quad)/FeatureServer/0';
const roads=JSON.parse(fs.readFileSync('data/gray-roads.geojson','utf8')).features;
const all=roads.flatMap(r=>(r.geometry.type==='LineString'?[r.geometry.coordinates]:r.geometry.coordinates).flat());
const bbox=[Math.min(...all.map(p=>p[0]))-.001,Math.min(...all.map(p=>p[1]))-.001,Math.max(...all.map(p=>p[0]))+.001,Math.max(...all.map(p=>p[1]))+.001];
async function fetchJson(url,params){const r=await fetch(url+'?'+new URLSearchParams(params),{signal:AbortSignal.timeout(90000),redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status+' '+url+' parameters '+Object.keys(params).join(','));const d=await r.json();if(d.error)throw Error(JSON.stringify(d.error));return d;}
const fields='FID,TRS_Q2';
const meta=await fetchJson(source,{f:'json'});if(meta.geometryType!=='esriGeometryPolygon'||fields.split(',').some(f=>!meta.fields.some(x=>x.name===f)))throw Error('Unexpected PLSS source schema');
const q={where:"1=1",geometry:bbox.join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',f:'json'};
const ids=await fetchJson(source+'/query',{...q,returnIdsOnly:'true'});
const oids=[...new Set(ids.objectIds||[])].sort((a,b)=>a-b);if(oids.length<1000||oids.length>100000)throw Error('Unexpected regional feature count '+oids.length);
const features=[];for(let i=0;i<oids.length;i+=50){const batch=oids.slice(i,i+50);const g=await fetchJson(source+'/query',{objectIds:batch.join(','),outFields:fields,returnGeometry:'true',outSR:'4326',f:'geojson'});if(g.type!=='FeatureCollection'||g.features.length!==batch.length)throw Error('Incomplete PLSS batch');const got=new Set(g.features.map(f=>Number(f.properties.FID)));if(batch.some(id=>!got.has(id)))throw Error('PLSS IDs mismatch');features.push(...g.features);}
console.log('Acquired '+features.length+' PLSS polygons');
// Validate which suffix is the parent quarter using complete 16-cell mapped sections.
// This is a source encoding check, not an assumption about a nominal PLSS grid.
const parse=p=>String(p.TRS_Q2??'').trim().toUpperCase().match(/^(\d{2})S(\d{2})W(\d{2})(NE|NW|SE|SW)(NE|NW|SE|SW)$/);
const sections=new Map();
for(const f of features){const m=parse(f.properties);if(!m)continue;const k=m[1]+'S'+m[2]+'W'+m[3];const poly=f.geometry?.type==='Polygon'?f.geometry.coordinates:f.geometry?.type==='MultiPolygon'?f.geometry.coordinates.flat():[];const pts=poly.flat();if(!pts.length)continue;const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);if(!sections.has(k))sections.set(k,new Map());sections.get(k).set(m[4]+m[5],{m,x:(Math.min(...xs)+Math.max(...xs))/2,y:(Math.min(...ys)+Math.max(...ys))/2});}
let n=0,first=0,last=0;for(const cells of sections.values()){if(cells.size!==16)continue;const a=[...cells.values()];const cx=a.reduce((s,p)=>s+p.x,0)/16,cy=a.reduce((s,p)=>s+p.y,0)/16;for(const p of a){const q=(p.y>=cy?'N':'S')+(p.x>=cx?'E':'W');n++;if(p.m[4]===q)first++;if(p.m[5]===q)last++;}}
console.log('Quarter suffix validation: '+JSON.stringify({n,first,last}));if(n<160||Math.max(first,last)/n<.95||Math.abs(first-last)/n<.5)throw Error('Ambiguous quarter encoding');
const parent=first>last?4:5;
const key=p=>{const m=parse(p);if(!m||Number(m[3])<1||Number(m[3])>36)return null;return {t:Number(m[1]),r:Number(m[2]),s:Number(m[3]),q:m[parent]};};
const cell=.01,grid=new Map();const index=p=>Math.floor(p/cell);
for(const f of features){const legal=key(f.properties);if(!legal)continue;const polys=f.geometry?.type==='Polygon'?[f.geometry.coordinates]:f.geometry?.type==='MultiPolygon'?f.geometry.coordinates:[];for(const poly of polys){const pts=poly.flat();if(!pts.length)continue;const x=pts.map(p=>p[0]),y=pts.map(p=>p[1]);for(let a=index(Math.min(...x)-.0002);a<=index(Math.max(...x)+.0002);a++)for(let b=index(Math.min(...y)-.0002);b<=index(Math.max(...y)+.0002);b++){const k=a+','+b;if(!grid.has(k))grid.set(k,[]);grid.get(k).push({poly,legal});}}}
function inRing(p,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;}
function nearRing(p,ring){const sx=111320*Math.cos(p[1]*Math.PI/180),sy=111320;for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length],ax=(a[0]-p[0])*sx,ay=(a[1]-p[1])*sy,dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*sy,t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1)));if(Math.hypot(ax+t*dx,ay+t*dy)<=10)return true;}return false;}
function midpoint(r){const ls=r.geometry.type==='LineString'?[r.geometry.coordinates]:r.geometry.coordinates,edges=[];let total=0;for(const l of ls)for(let i=1;i<l.length;i++){const a=l[i-1],b=l[i],len=Math.hypot((a[0]-b[0])*Math.cos((a[1]+b[1])*Math.PI/360),a[1]-b[1]);if(len>0){edges.push({a,b,len});total+=len;}}let remaining=total/2;for(const {a,b,len} of edges){if(remaining<=len){const t=remaining/len;return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];}remaining-=len;}return null;}
const labels={};let misses=0;for(const r of roads){const p=midpoint(r);if(!p){misses++;continue;}const candidates=new Map();for(const {poly,legal} of grid.get(index(p[0])+','+index(p[1]))||[]){if((inRing(p,poly[0])&&!poly.slice(1).some(r=>inRing(p,r)))||poly.some(r=>nearRing(p,r)))candidates.set(JSON.stringify(legal),legal);}
const refs=[...candidates.values()].sort((a,b)=>a.t-b.t||a.r-b.r||a.s-b.s||a.q.localeCompare(b.q));if(!refs.length){misses++;continue;}labels['ng911:'+r.properties.NGSEGID]={refs,point:p.map(x=>Number(x.toFixed(6)))};}
const matched=Object.keys(labels).length;if(matched<roads.length*.95)throw Error('Insufficient PLSS coverage '+matched+'/'+roads.length+'; quarter-quarter field samples '+JSON.stringify([...new Set(features.slice(0,1000).map(f=>f.properties.TRS_Q2))]));
const roadSha=crypto.createHash('sha256').update(fs.readFileSync('data/gray-roads.geojson')).digest('hex');
fs.writeFileSync('data/road-plss.json',JSON.stringify({source,sourceItem:'0c8d879c5d494a109323d5832f0bb209',acquired:new Date().toISOString(),sourceFeatures:features.length,quarterEncoding:{n,first,last,parent},roadSha,matched,misses,method:'Road length midpoint; mapped quarter-quarter polygons aggregated to parent quarters containing midpoint or within 10 m of polygon boundary. Not legal survey.',labels}));
console.log('PLSS match '+matched+'/'+roads.length+'; unmatched '+misses);
