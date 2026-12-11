import manifest from "../data/gray-roads-manifest.json" with {type: "json"};
const {source: ROAD_LAYER, itemId: ROAD_ITEM} = manifest;
const p=[-100.4,37.8];
const feature=(id,properties,geometry)=>({type:"Feature",properties:{OBJECTID:id,...properties},geometry});
const road=(id,xy,extra={})=>feature(id,{NGSEGID:"r"+id,COUNTY_L:"GRAY",COUNTY_R:"GRAY",...extra},{type:"LineString",coordinates:[p,xy]});
const roads=[road(1,[-100.41,37.8]),road(2,[-100.39,37.8]),road(3,[-100.4,37.81])];
const crashes=Array.from({length:38},(_,i)=>feature(i+1,{ACCIDENT_KEY:"crash"+i,ACC_COUNTY:"GRAY",ACC_YEAR:String(2016+i%5),ACC_SEVERITY:"INJURY",MOST_SERIOUS_INJURY:"D",STATE_SYSTEM_IND:"N"},i<34?{type:"Point",coordinates:p}:null));
const mock=({duplicate=false,changed=false,badCounty=false,itemUrl=ROAD_LAYER,dropYear=null,crashRows=crashes,roadRows=roads,pageSize=2}={})=>{
 let reads=0;
 return async (url,q)=>{
  if(url.includes("/sharing/"))return {id:ROAD_ITEM,access:"public",url:itemUrl};
  const r=url.startsWith(ROAD_LAYER), rows=r?roadRows:(dropYear?crashRows.map(f=>f.properties.ACC_YEAR===dropYear?{...f,properties:{...f.properties,ACC_YEAR:"2021"}}:f):crashRows);
  if(!url.endsWith("/query"))return {geometryType:r?"esriGeometryPolyline":"esriGeometryPoint",objectIdField:"OBJECTID",maxRecordCount:pageSize,fields:Object.keys(rows[0].properties).map(name=>({name}))};
  if(q.returnCountOnly)return {count:rows.length};
  if(q.returnIdsOnly){const ids=rows.map(f=>f.properties.OBJECTID);if(!r&&changed&&++reads>1)ids[0]=999;return {objectIds:ids};}
  const ids=q.objectIds.split(",").map(Number);
  const features=rows.filter(f=>ids.includes(f.properties.OBJECTID)).map(f=>structuredClone(f));
  if(!r&&duplicate&&features.length>1)features[1].properties.ACCIDENT_KEY=features[0].properties.ACCIDENT_KEY;
  if(!r&&badCounty)features[0].properties.ACC_COUNTY="FORD";
  return {type:"FeatureCollection",features};
 };
};
export {p, feature, road, roads, crashes, mock};
