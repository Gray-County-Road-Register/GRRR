const base='https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/';
async function get(service,params) {
 const url=base+service+'/query?'+new URLSearchParams({f:'json',...params});
 const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(110000)});
 if(!r.ok)throw Error('HTTP '+r.status);
 const d=await r.json();if(d.objectIds){console.log("inventory",d.objectIds.length);return d.objectIds}if(d.error)throw Error(JSON.stringify(d.error));
 console.log('count',d.features.length,'truncated',!!d.exceededTransferLimit);
 return d.features;
}
async function crashes(s){
 const rows=await get(s,{where:"UPPER(ACC_COUNTY) = 'GRAY'",outFields:'ACC_YEAR,ACC_MONTH_NUMBER,ACC_DAY_OF_MONTH,WORK_ZONE_ACCS,STATE_SYSTEM_IND',returnGeometry:false});
 console.log(s,'values',JSON.stringify(Object.entries(Object.groupBy(rows,({attributes:a})=>[a.WORK_ZONE_ACCS,a.STATE_SYSTEM_IND].join('/'))).map(([k,v])=>[k,v.length])),'missing dates',rows.filter(({attributes:a})=>!a.ACC_DAY_OF_MONTH||!a.ACC_MONTH_NUMBER).length);
}
async function projects(){
 const rows=await get('Projects_KHUB/MapServer/2',{where:"RouteID LIKE '035%' AND (d_actual_start_date IS NOT NULL OR d_actual_end_date IS NOT NULL)",outFields:'d_proj_full_num,route_name,wtyp_name,prdc_friendly_loc_desc,d_actual_start_date,d_actual_end_date,RouteID',returnGeometry:true,outSR:4326,geometryPrecision:6});
 let selected=rows.filter(({attributes:a})=>Math.max(a.d_actual_end_date,a.d_actual_start_date)>=Date.UTC(2016,0,1));
 for(const {attributes:a,geometry:g} of selected)console.log('ROAD',a.d_proj_full_num,a.RouteID,a.route_name,g?.paths?.map(p=>p.length).join(','),g?.paths?.[0][0],g?.paths?.at(-1).at(-1));
}
await Promise.all([projects().catch(console.error),...['Accidents/FeatureServer/0','Accidents_State/MapServer/0','Accidents_SHSP/MapServer/0'].map(s=>crashes(s).catch(e=>console.error(s,e.message)))]);