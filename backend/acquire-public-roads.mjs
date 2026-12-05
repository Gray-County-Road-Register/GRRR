// Acquire only the designated public-release ArcGIS item. No database credentials or writes.
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
const itemId='a922f0fa907845a19c4e664055347c61';
const itemUrl='https://www.arcgis.com/sharing/rest/content/items/'+itemId;
const allowed=u=>u.protocol==='https:'&&!u.username&&!u.password&&(u.hostname==='www.arcgis.com'||/^services[0-9]*\.arcgis\.com$/.test(u.hostname)||u.hostname==='services.kansasgis.org');
async function get(base,params={}){
 const u=new URL(base);if(!allowed(u))throw Error('Unexpected service host');
 for(const [k,v] of Object.entries(params))u.searchParams.set(k,String(v));
 const r=await fetch(u,{signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!r.ok)throw Error('HTTP '+r.status+' from '+u.hostname);
 const d=await r.json();if(d.error)throw Error('ArcGIS error '+d.error.code+': '+d.error.message);return d;
}
const item=await get(itemUrl,{f:'json'});
if(item.id!==itemId||item.access!=='public'||!item.url||!/road centerline/i.test(item.title||''))throw Error('Public-release item identity not confirmed');
let service=item.url.replace(/\/$/,'');
const meta=await get(service,{f:'json'});
if(meta.layers){
 const layers=meta.layers.filter(x=>/road.?centerline/i.test(x.name));
 if(layers.length!==1)throw Error('Ambiguous road layer');
 service+='/'+layers[0].id;
}
const layer=await get(service,{f:'json'});
const fields=new Set((layer.fields||[]).map(f=>f.name));
const oid=layer.objectIdField||layer.objectIdFieldName||layer.fields?.find(x=>x.type==='esriFieldTypeOID')?.name;
if(layer.geometryType!=='esriGeometryPolyline'||!oid||!['NGSEGID','COUNTY_L','COUNTY_R'].every(x=>fields.has(x))||(!fields.has('LABEL')&&!fields.has('RD')))throw Error('Expected road source schema missing');
const where="UPPER(COUNTY_L) IN ('GRAY','GRAY COUNTY') OR UPPER(COUNTY_R) IN ('GRAY','GRAY COUNTY')";
const count=await get(service+'/query',{where,returnCountOnly:true,f:'json'});
const ids=await get(service+'/query',{where,returnIdsOnly:true,f:'json'});
if(!Number.isSafeInteger(count.count)||count.count<1||count.count>50000||!Array.isArray(ids.objectIds)||ids.objectIds.some(x=>!Number.isSafeInteger(x))||new Set(ids.objectIds).size!==count.count||ids.objectIds.length!==count.count)throw Error('Gray County absent, incomplete, or unexpectedly large; request data steward release');
const wanted=[oid,'NGSEGID','COUNTY_L','COUNTY_R','LABEL','RD','SURFACE','STATUS','RDCLASS'].filter(x=>fields.has(x));
const all=[],seen=new Set(),ordered=[...ids.objectIds].sort((a,b)=>a-b);
for(let i=0;i<ordered.length;i+=200){
 const batch=ordered.slice(i,i+200),expected=new Set(batch);
 const page=await get(service+'/query',{f:'geojson',objectIds:batch.join(','),outFields:wanted.join(','),returnGeometry:true,outSR:4326});
 if(!Array.isArray(page.features)||page.exceededTransferLimit||page.features.length!==batch.length)throw Error('Incomplete batch');
 for(const f of page.features){const id=f.properties?.[oid];if(!expected.has(id)||seen.has(id))throw Error('Unexpected feature ID');seen.add(id);all.push(f);}
}
if(seen.size!==count.count)throw Error('Incomplete county coverage in source query');
const raw=JSON.stringify({type:'FeatureCollection',features:all});
await fs.mkdir('road-acquisition',{recursive:true});
await fs.writeFile('road-acquisition/gray.geojson',raw);
const manifest={itemId,title:item.title,source:service,itemModified:item.modified,extractedAt:new Date().toISOString(),sourceFeatureCount:count.count,sha256:createHash('sha256').update(raw).digest('hex'),status:'candidate_only',limitations:'Source query completeness is not legal road inventory completeness or maintenance jurisdiction verification.'};
await fs.writeFile('road-acquisition/manifest.json',JSON.stringify(manifest,null,2));
console.log(JSON.stringify(manifest));
