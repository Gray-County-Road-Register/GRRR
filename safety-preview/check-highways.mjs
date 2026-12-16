const base='https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/';
async function get(service,params) {
 const url=base+service+'/query?'+new URLSearchParams({f:'json',...params});
 const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(110000)});
 if(!r.ok)throw Error('HTTP '+r.status);
 const d=await r.json();if(d.objectIds){console.log("inventory",d.objectIds.length);return d.objectIds}if(d.error)throw Error(JSON.stringify(d.error));
 console.log('count',d.features.length,'truncated',!!d.exceededTransferLimit);
 return d.features;
}
async function crashes(){
const s='Accidents/FeatureServer/0',where="UPPER(ACC_COUNTY) = 'GRAY'";
const ids=await get(s,{where,returnIdsOnly:true});
const rows=[];
for(let i=0;i<ids.length;i+=100)rows.push(...await get('Accidents/FeatureServer/0',{where,objectIds:ids.slice(i,i+100),outFields:'ACC_YEAR,ACC_MONTH_NUMBER,ACC_DAY_OF_MONTH,WORK_ZONE_ACCS,STATE_SYSTEM_IND',returnGeometry:false}));
console.log('crash fields',Object.entries(Object.groupBy(rows,({attributes:a})=>[a.WORK_ZONE_ACCS,a.STATE_SYSTEM_IND].join('/'))).map(([k,v])=>[k,v.length]),'missing dates',rows.filter(({attributes:a})=>!a.ACC_DAY_OF_MONTH||!a.ACC_MONTH_NUMBER).length);
}
async function projectQuery(){
const projects=await get('Projects_KHUB/MapServer/2',{geometry:'-100.665,37.46,-100.22,38.0',geometryType:'esriGeometryEnvelope',spatialRel:'esriSpatialRelIntersects',inSR:4326,outSR:4326,where:"1=1",outFields:'d_proj_full_num,route_name,wtyp_name,prdc_friendly_loc_desc,d_scheduled_start_date,d_scheduled_end_date,d_actual_start_date,d_actual_end_date,d_proj_completed_ind,RouteID,d_primary_cnty_county_cd',returnGeometry:false});
const iso=v=>v?new Date(v).toISOString().slice(0,10):'-';
const distinct=new Map();
for(const {attributes:a} of projects){
 if(Math.max(a.d_scheduled_end_date,a.d_actual_end_date,a.d_scheduled_start_date,a.d_actual_start_date)<Date.UTC(2016,0,1))continue;
 const id=a.d_proj_full_num;
 distinct.set(id,[id,a.route_name,a.RouteID,a.d_primary_cnty_county_cd,iso(a.d_actual_start_date),iso(a.d_actual_end_date),iso(a.d_scheduled_start_date),iso(a.d_scheduled_end_date),a.d_proj_completed_ind,a.wtyp_name,a.prdc_friendly_loc_desc].join('|'));
}
console.log('total',new Set(projects.map(p=>p.attributes.d_proj_full_num)).size,'recent',distinct.size);
for(const row of [...distinct.values()].sort().slice(0,150))console.log('PROJECT',row);
}
await Promise.allSettled([crashes().catch(console.error),projectQuery().catch(console.error)]);