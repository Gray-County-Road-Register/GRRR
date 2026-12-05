"use strict";
const $=id=>document.getElementById(id);
const state={roads:[],records:[],selected:null,map:null,layer:null,recordError:false,recordsLoaded:false};
const source="https://services.kansasgis.org/arcgis4/rest/services/NG911/NG911/MapServer/1/query";
const label=r=>r.properties.LABEL||r.properties.RD||"Unnamed road";
const seg=r=>typeof r.properties.NGSEGID==="string"&&r.properties.NGSEGID.trim()?"ng911:"+r.properties.NGSEGID.trim():"";
const ref=r=>seg(r)||"Provisional feature "+r.properties.OBJECTID;
const val=id=>$(id).value.trim();
function node(tag,value){const n=document.createElement(tag);n.textContent=value;return n;}
function history(){
 const box=$("history");box.replaceChildren();
 if(state.recordError){box.textContent="Live public records could not be loaded. Try again later.";return;}
 if(!state.recordsLoaded){box.textContent="Loading published records…";return;}
 if(!state.selected){box.textContent="Select a road to view its record.";return;}
 if(!seg(state.selected)||state.roads.filter(r=>seg(r)===seg(state.selected)).length!==1){box.textContent="Source segment ID unavailable; record association is not enabled.";return;}
 const records=state.records.filter(r=>r.segment_id===seg(state.selected)).sort((a,b)=>String(b.observed_on).localeCompare(String(a.observed_on)));
 if(!records.length){box.textContent="No published observations. Road condition and maintenance history are unknown.";return;}
 for(const r of records){const item=document.createElement("article");item.className="record";item.append(node("strong",String(r.observed_on)+" · "+String(r.category)),node("p",String(r.description)),node("p","Evidence: "+String(r.evidence_status)+" · Condition: "+String(r.condition||"unknown")),node("p","Record: "+String(r.id)+" · Source: "+String(r.source)));box.append(item);}
}
function selectRoad(r,zoom=false){
 state.selected=r;$("road-name").textContent=label(r);$("road-meta").textContent="Source reference: "+ref(r)+" · Surface: "+(r.properties.RD_RENDER||r.properties.SURFACE||"Unknown")+" · Maintenance jurisdiction unverified";
 $("road-ref").value=(label(r)+" | "+ref(r)).slice(0,150);
 $("roads").value=String(r.properties.OBJECTID);
 if(state.layer){state.layer.eachLayer(l=>{const chosen=l.feature.properties.OBJECTID===r.properties.OBJECTID;l.setStyle({color:chosen?"#a75a14":"#356e79",weight:chosen?6:2.5});if(chosen&&zoom)state.map.fitBounds(l.getBounds(),{maxZoom:15,padding:[25,25]});});}
 history();
}
function listRoads(){
 const q=val("search").toLowerCase();const list=$("roads");list.replaceChildren();
 const matching=state.roads.filter(r=>(label(r)+" "+ref(r)).toLowerCase().includes(q));
 for(const r of matching){const o=node("option",label(r)+" · "+ref(r));o.value=String(r.properties.OBJECTID);list.append(o);}
 if(!matching.length){const o=node("option","No matching segments");o.disabled=true;list.append(o);}
 if(state.selected)list.value=String(state.selected.properties.OBJECTID);
}
async function json(url){const res=await fetch(url,{signal:AbortSignal.timeout(20000)});if(!res.ok)throw new Error("HTTP "+res.status);const data=await res.json();if(data.error)throw new Error(data.error.message||"Source query error");return data;}
async function loadRecords(){
 try{
 const cfg=window.GRRR_CONFIG;if(!cfg)throw Error("Configuration unavailable");
 const records=[];let cursor=null;const seen=new Set();
 for(;;){
  const params=new URLSearchParams({select:"id,segment_id,observed_on,published_on,category,condition,position,description,activity,severity,evidence_status,source,supersedes",order:"id.asc",limit:"500"});
  if(cursor)params.set("id","gt."+cursor);
  const res=await fetch(cfg.url+"/rest/v1/grrr_published?"+params,{headers:{apikey:cfg.publishableKey},cache:"no-store",signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error("HTTP "+res.status);const page=await res.json();if(!Array.isArray(page))throw Error("Invalid records");
  if(!page.length)break;
  for(const row of page){if(typeof row.id!=="string"||seen.has(row.id))throw Error("Invalid record ID");seen.add(row.id);records.push(row);}
  cursor=page.at(-1).id;
 }
 state.records=records;state.recordsLoaded=true;$("download-records").disabled=false;
 }catch(e){state.recordError=true;}history();
}
$("download-records").addEventListener("click",()=>{if(!state.recordsLoaded)return;const blob=new Blob([JSON.stringify({observations:state.records},null,2)],{type:"application/json"});const href=URL.createObjectURL(blob);const a=document.createElement("a");a.href=href;a.download="grrr-published-observations.json";a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);});
async function loadRoads(){
 if(!window.L){$("map-status").textContent="Map library failed to load. Anonymous submissions are not yet open.";return;}
 state.map=L.map("map").setView([37.74,-100.43],10);
 // No external tile layer in preview; avoid third-party tile traffic and usage costs.
 L.control.scale({imperial:true,metric:false}).addTo(state.map);
 try{
 const where="UPPER(COUNTY_L) IN ('GRAY','GRAY COUNTY') OR UPPER(COUNTY_R) IN ('GRAY','GRAY COUNTY')";
 const base={where,f:"json"};
 const ids=await json(source+"?"+new URLSearchParams({...base,returnIdsOnly:"true"}));
 if(!Array.isArray(ids.objectIds)||!ids.objectIds.length)throw new Error("No Gray County features returned");
 const unique=[...new Set(ids.objectIds)].sort((a,b)=>a-b);const roads=[];
 for(let i=0;i<unique.length;i+=300){
 const page=await json(source+"?"+new URLSearchParams({f:"geojson",objectIds:unique.slice(i,i+300).join(","),outFields:"OBJECTID,NGSEGID,NGKSSEGID,LABEL,RD,RD_RENDER,SURFACE",returnGeometry:"true",outSR:"4326"}));
 if(!Array.isArray(page.features)||page.exceededTransferLimit)throw new Error("Incomplete feature response");
 roads.push(...page.features.filter(r=>r.geometry&&["LineString","MultiLineString"].includes(r.geometry.type)));
 }
 if(roads.length!==unique.length||new Set(roads.map(r=>r.properties.OBJECTID)).size!==unique.length)throw new Error("Incomplete or duplicate geometry");
 state.roads=roads.sort((a,b)=>label(a).localeCompare(label(b))||ref(a).localeCompare(ref(b)));
 state.layer=L.geoJSON(state.roads,{style:{color:"#356e79",weight:2.5},onEachFeature:(r,l)=>{l.on("click",()=>selectRoad(r));l.bindTooltip(node("span",label(r)));}}).addTo(state.map);
 state.map.fitBounds(state.layer.getBounds(),{padding:[15,15]});listRoads();
 $("map-status").textContent=roads.length.toLocaleString()+" provisional source features loaded. Coverage and jurisdiction not verified.";
 }catch(e){$("map-status").textContent="Road geometry unavailable or incomplete. No condition inference is possible. Try refreshing later.";listRoads();console.warn("Road source:",e);}
}
$("search").addEventListener("input",listRoads);
$("roads").addEventListener("change",()=>{const r=state.roads.find(r=>String(r.properties.OBJECTID)===$("roads").value);if(r)selectRoad(r,true);});
const today=new Date();const localDay=[today.getFullYear(),String(today.getMonth()+1).padStart(2,"0"),String(today.getDate()).padStart(2,"0")].join("-");
$("date").value=localDay;$("date").max=localDay;
$("report").addEventListener("submit",event=>{event.preventDefault();});
loadRecords();loadRoads();
