// Private, scheduled source acquisition. No public API or database mutation.
export const ROAD_ITEM = "a922f0fa907845a19c4e664055347c61";
export const ROAD_LAYER = "https://services6.arcgis.com/7XhimSpf8B7lHIMy/arcgis/rest/services/RoadCenterline_NG911_GCS/FeatureServer/0";
export const CRASH_LAYER = "https://services1.arcgis.com/q2CglofYX6ACNEeu/ArcGIS/rest/services/Highest_Severity_by_Crash/FeatureServer/1";
const ROAD_WHERE = "UPPER(COUNTY_L) IN ('GRAY','GRAY COUNTY') OR UPPER(COUNTY_R) IN ('GRAY','GRAY COUNTY')";
const CRASH_WHERE = "UPPER(ACC_COUNTY) = 'GRAY'";
const ROAD_FIELDS = ["NGSEGID","COUNTY_L","COUNTY_R","LABEL","RD","SURFACE","STATUS","RDCLASS","MUNI_L","MUNI_R","SPDLIMIT","TRAVEL","ELEV_F","ELEV_T","LRSKEY","L_UPDATE","NGKSSEGID"];
const required = (p,names) => names.every(k => Object.hasOwn(p,k));
const gray = x => ["GRAY","GRAY COUNTY"].includes(String(x??"").trim().toUpperCase());
const fail = s => { throw new Error(s); };
const fc = features => ({type:"FeatureCollection",features});
const inArea = p => Array.isArray(p) && p.length>=2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0]>=-101 && p[0]<=-99.9 && p[1]>=37.25 && p[1]<=38.25;
const parts = g => g?.type==="LineString" ? [g.coordinates] : g?.type==="MultiLineString" ? g.coordinates : [];
const textID = x => typeof x==="string" && x.trim().length>0;
export async function getJSON(base,params={},fetcher=fetch){
  const u=new URL(base);
  if (u.protocol!=="https:" || u.username || u.password || !["www.arcgis.com","services6.arcgis.com","services1.arcgis.com"].includes(u.hostname)) fail("Unexpected source host");
  for(const [k,v] of Object.entries(params))u.searchParams.set(k,String(v));
  const r=await fetcher(u,{redirect:"error",signal:AbortSignal.timeout(30000)});
  if(!r.ok)fail("Source HTTP "+r.status);
  const d=await r.json();
  if(!d || d.error)fail("ArcGIS response error "+(d?.error?.code??"unknown"));
  return d;
}
async function inventory(layer,where,get){
  const c=await get(layer+"/query",{where,returnCountOnly:true,f:"json"});
  const a=await get(layer+"/query",{where,returnIdsOnly:true,f:"json"});
  if(!Number.isSafeInteger(c.count)||c.count<1||c.count>10000||!Array.isArray(a.objectIds)||a.objectIds.length!==c.count||a.objectIds.some(x=>!Number.isSafeInteger(x))||new Set(a.objectIds).size!==c.count)fail("Invalid or incomplete source inventory");
  return [...a.objectIds].sort((a,b)=>a-b);
}
export async function acquire(kind,get=getJSON){
  if(!["roads","crashes"].includes(kind))fail("Unknown source");
  const roads=kind==="roads", layer=roads?ROAD_LAYER:CRASH_LAYER, where=roads?ROAD_WHERE:CRASH_WHERE;
  if(roads){
    const item=await get("https://www.arcgis.com/sharing/rest/content/items/"+ROAD_ITEM,{f:"json"});
    if(item.id!==ROAD_ITEM||item.access!=="public"||!item.url||![ROAD_LAYER,ROAD_LAYER.replace(/\/0$/,"")].map(s=>s.toLowerCase()).includes(item.url.replace(/\/$/,"").toLowerCase()))fail("Public-release road item identity changed");
  }
  const meta=await get(layer,{f:"json"});
  const fields=new Set((meta.fields??[]).map(f=>f.name));
  const oid=meta.objectIdField||meta.objectIdFieldName||meta.fields?.find(f=>f.type==="esriFieldTypeOID")?.name;
  const needed=roads?["NGSEGID","COUNTY_L","COUNTY_R"]:["ACCIDENT_KEY","ACC_COUNTY","ACC_YEAR","ACC_SEVERITY","MOST_SERIOUS_INJURY","STATE_SYSTEM_IND"];
  if(!oid||!needed.every(f=>fields.has(f))||meta.geometryType!==(roads?"esriGeometryPolyline":"esriGeometryPoint"))fail("Source schema changed");
  const ids=await inventory(layer,where,get), all=[], seen=new Set(), stable=new Set();
  const outFields=roads?[oid,...ROAD_FIELDS.filter(f=>fields.has(f))].join(","):"*";
  const size=Math.min(100,meta.maxRecordCount||100);
  if(!Number.isSafeInteger(size)||size<1)fail("Invalid page size");
  for(let i=0;i<ids.length;i+=size){
    const batch=ids.slice(i,i+size), expected=new Set(batch);
    const d=await get(layer+"/query",{where,objectIds:batch.join(","),outFields,returnGeometry:true,outSR:4326,f:"geojson"});
    if(d.type!=="FeatureCollection"||!Array.isArray(d.features)||d.exceededTransferLimit||d.properties?.exceededTransferLimit||d.features.length!==batch.length)fail("Incomplete feature batch");
    for(const f of d.features){
      const p=f.properties??{}, id=p[oid], key=p[roads?"NGSEGID":"ACCIDENT_KEY"];
      if(f.type!=="Feature"||!expected.has(id)||seen.has(id)||!textID(key)||stable.has(key)||!required(p,needed))fail("Invalid or duplicate source feature");
      if(roads){
        if(!gray(p.COUNTY_L)&&!gray(p.COUNTY_R))fail("Unexpected road county");
        const lines=parts(f.geometry);
        if(!Array.isArray(lines)||!lines.length||!lines.every(l=>Array.isArray(l)&&l.length>=2&&l.every(inArea)))fail("Invalid road geometry");
      }else{
        if(!gray(p.ACC_COUNTY)||!/^20\d\d$/.test(String(p.ACC_YEAR))||!["FATAL","INJURY"].includes(p.ACC_SEVERITY)||!["F","D"].includes(p.MOST_SERIOUS_INJURY))fail("Unexpected crash classification");
        if(f.geometry!==null&&(f.geometry?.type!=="Point"||!inArea(f.geometry.coordinates)))fail("Invalid crash geometry");
      }
      seen.add(id);stable.add(key);all.push(f);
    }
  }
  const finalIDs=await inventory(layer,where,get);
  if(seen.size!==ids.length||finalIDs.length!==ids.length||finalIDs.some((x,i)=>x!==ids[i]))fail("Source inventory changed during acquisition");
  return {source:layer,where,sourceEditDate:meta.editingInfo?.lastEditDate??null,data:fc(all.sort((a,b)=>a.properties[oid]-b.properties[oid]))};
}
// NG911 topology requires endpoint breaks even at some grade-separated crossings.
// These are candidates, not confirmed at-grade intersections or surveyed locations.
// Exact endpoint match after 7-decimal WGS84 rounding (~1 cm); no proximity snapping.
export function deriveIntersections(roads){
  const nodes=new Map();
  for(const f of roads.features){
    const p=f.properties,lines=parts(f.geometry);
    lines.forEach((raw,part)=>{
      // Collapse repeated vertices so a duplicated end vertex does not hide a real endpoint; skip zero-length parts.
      const line=[];
      for(const c of raw){const xy=c.slice(0,2).map(x=>Number(x.toFixed(7)));if(!line.length||xy.some((x,i)=>x!==line.at(-1)[i]))line.push(xy);}
      if(line.length<2) return;
      for(const [end,index] of [["start",0],["end",line.length-1]]){
        const xy=line[index], key=xy.join(",");
        const node=nodes.get(key)??{xy,legs:[]};
        const elevation=lines.length===1?(end==="start"?p.ELEV_F:p.ELEV_T):null;
        node.legs.push({segment:p.NGSEGID,part,end,label:p.LABEL||p.RD||null,elevation:Number.isInteger(elevation)?elevation:null});
        nodes.set(key,node);
      }
    });
  }
  return fc([...nodes.entries()].filter(([,n])=>n.legs.length>=3&&new Set(n.legs.map(l=>l.segment)).size>=2).sort(([a],[b])=>a.localeCompare(b)).map(([id,n])=>{
    const e=n.legs.map(l=>l.elevation), distinct=new Set(e.filter(x=>x!==null));
    return {type:"Feature",id:"ng911-node:"+id,geometry:{type:"Point",coordinates:n.xy},properties:{
      candidate_only:true,leg_count:n.legs.length,grade_status:distinct.size>1?"conflicting_elevation_codes":"unverified",legs:n.legs
    }};
  }));
}
async function digest(s){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,"0")).join("");}
async function verifyCrashHistory(bucket, manifest, features) {
  const file = manifest?.files?.["crashes.geojson"];
  if (!textID(file?.key) || !textID(file.sha256)) fail("Previous crash snapshot reference missing");
  const object = await bucket.get(file.key);
  if (!object) fail("Previous crash snapshot missing");
  const body = await object.text();
  if (await digest(body) !== file.sha256) fail("Previous crash snapshot checksum mismatch");
  const prior = JSON.parse(body);
  if (prior.type !== "FeatureCollection" || !Array.isArray(prior.features) ||
      prior.features.length !== manifest.counts.crashes) fail("Previous crash snapshot invalid");

  // ArcGIS can renumber OBJECTIDs. Compare locations by stable crash key.
  const current = new Map(features.map(f => [f.properties.ACCIDENT_KEY, f.geometry]));
  for (const crash of prior.features) {
    const key = crash.properties.ACCIDENT_KEY;
    if (!current.has(key)) fail("Historical crash key missing; manual review required");
    if (crash.geometry !== null && current.get(key) === null) {
      fail("Historical crash location missing; manual review required");
    }
  }
}
export async function collect(env,{get=getJSON,now=new Date(),runId=crypto.randomUUID()}={}){
  if(!env.SAFETY_ARCHIVE)fail("Private SAFETY_ARCHIVE R2 binding missing");
  const bucket=env.SAFETY_ARCHIVE;
  const previous=await bucket.get("latest.json");
  const prev=previous?await previous.json():null;
  // Never replace the accepted pointer with a failed or incomplete acquisition.
  const roads=await acquire("roads",get), crashes=await acquire("crashes",get);
  const counts={roads:roads.data.features.length,crashes:crashes.data.features.length};
  const roadFloor=Math.max(1,Math.ceil((prev?.counts?.roads??1985)*0.9));
  if(counts.roads<roadFloor||counts.crashes<Math.max(38,prev?.counts?.crashes??0))fail("Source count regression; manual review required");
  const intersections=deriveIntersections(roads.data);
  if(!intersections.features.length)fail("No derived junction candidates; manual review required");
  counts.intersections=intersections.features.length;
  counts.crashesGeoreferenced=crashes.data.features.filter(f=>f.geometry!==null).length;
  if(counts.crashesGeoreferenced<Math.max(34,prev?.counts?.crashesGeoreferenced??0))fail("Georeferenced crash count regression");
  const years=[...new Set(crashes.data.features.map(f=>String(f.properties.ACC_YEAR)))].sort();
  if(!["2016","2017","2018","2019","2020"].every(y=>years.includes(y)))fail("Historical crash coverage regression");
  if (previous) await verifyCrashHistory(bucket, prev, crashes.data.features);
  const prefix="runs/"+now.toISOString()+"/"+runId+"/";
  const payloads=[["roads.geojson",roads.data],["crashes.geojson",crashes.data],["intersection-candidates.geojson",intersections]];
  const files={};
  for(const [name,data] of payloads){
    const body=JSON.stringify(data),key=prefix+name;
    await bucket.put(key,body,{httpMetadata:{contentType:"application/geo+json"}});
    files[name]={key,sha256:await digest(body)};
  }
  const manifest={schemaVersion:1,runId,acquiredAt:now.toISOString(),counts,crashYears:years,files,
    sources:{roads:{url:roads.source,where:roads.where,sourceEditDate:roads.sourceEditDate,itemId:ROAD_ITEM},crashes:{url:crashes.source,where:crashes.where,sourceEditDate:crashes.sourceEditDate}},
    limitations:["Private candidate snapshots only","2016–2020 source covers fatal and suspected serious injury crashes only; not all crashes","Non-state system includes municipal streets","Derived nodes are unverified; grade, jurisdiction, control and completeness need review","No causal or engineering determination from proximity alone"]};
  const body=JSON.stringify(manifest);
  await bucket.put(prefix+"manifest.json",body,{httpMetadata:{contentType:"application/json"}});
  // Publish only against the exact history checked above, including an empty archive.
  const onlyIf = previous ? {etagMatches: previous.etag} : new Headers({"If-None-Match": "*"});
  const published = await bucket.put("latest.json", body, {
    onlyIf,
    httpMetadata: {contentType: "application/json"}
  });
  if (published === null) fail("Latest snapshot changed during acquisition; retry from the new baseline");
  return manifest;
}
export default {
  fetch(){return new Response("Not found",{status:404});},
  // Awaited (not waitUntil) so a failed acquisition is recorded as a failed cron invocation.
  async scheduled(_controller,env){
    try{const m=await collect(env);console.log(JSON.stringify({runId:m.runId,counts:m.counts,crashYears:m.crashYears}));}
    catch(e){console.error("Safety acquisition failed",e.message);throw e;}
  }
};
