import fs from 'node:fs';
const file=process.argv[2];
if(!file)throw Error('Usage: node backend/prepare-road-candidates.mjs input.geojson');
const data=JSON.parse(fs.readFileSync(file,'utf8'));
if(data.type!=='FeatureCollection'||!Array.isArray(data.features))throw Error('Expected WGS84 GeoJSON FeatureCollection');
if(data.crs)throw Error('Reproject explicitly to WGS84 before export');
const county=v=>typeof v==='string'&&/^GRAY(?: COUNTY)?$/i.test(v.trim());
const seen=new Set(),out=[];
function line(a){return Array.isArray(a)&&a.length>=2&&a.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=-180&&p[0]<=180&&p[1]>=-90&&p[1]<=90)}
for(const f of data.features){
 const p=f.properties;
 if(!p||(!Object.hasOwn(p,'COUNTY_L')&&!Object.hasOwn(p,'COUNTY_R')))throw Error('Missing county fields');
 if(!county(p.COUNTY_L)&&!county(p.COUNTY_R))continue;
 const id=typeof p.NGSEGID==='string'?p.NGSEGID.trim():'';
 if(!id||id.length>120||seen.has(id))throw Error('Missing, long, or duplicate NGSEGID: '+id);
 seen.add(id);
 const name=[p.LABEL,p.RD].find(x=>typeof x==='string'&&x.trim());
 if(!name)throw Error('Missing road name: '+id);
 const g=f.geometry;
 if(!g||!(g.type==='LineString'?line(g.coordinates):g.type==='MultiLineString'&&Array.isArray(g.coordinates)&&g.coordinates.length>0&&g.coordinates.every(line)))throw Error('Invalid geometry: '+id);
 out.push({segment_id:'ng911:'+id,road_name:name.trim(),active:false,source_id:id,county_left:p.COUNTY_L??null,county_right:p.COUNTY_R??null,geometry:g,review_status:'unverified'});
}
if(!out.length)throw Error('No matching Gray County features; inspect dataset coverage and county values');
out.sort((a,b)=>a.segment_id.localeCompare(b.segment_id));
console.log(JSON.stringify({source:'Kansas NG911 public-release candidate; verify source before use',candidate_count:out.length,records:out},null,2));
