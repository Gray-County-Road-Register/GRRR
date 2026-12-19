// Only use public positions. Never reconstruct private GPS.
import {distanceToRoad} from "./road-distance.mjs";

function publicPoint(record,road){
 const position=String(record.position||"").trim();
 // A road projection is rounded to three decimals before publication.
 const rounded=position.match(/^(-?\d{1,2}\.\d{3}), (-?\d{1,3}\.\d{3}) \(Approximate road pin\)$/);
 if(rounded){
  const lat=Number(rounded[1]),lon=Number(rounded[2]);
  return distanceToRoad(road,lat,lon)<=100?{lat,lon,approximate:true,source:"Approximate road pin"}:null;
 }
 const match=position.match(/^(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)\s*\((Photo GPS|Current location|Manual pin)\)$/);
 if(!match)return null;
 const lat=Number(match[1]),lon=Number(match[2]);
 return distanceToRoad(road,lat,lon)<=200?{lat,lon,approximate:false,source:match[3]}:null;
}

function roadMidpoint(road){
 const geometry=road.geometry;
 const lines=geometry.type==="LineString"?[geometry.coordinates]:geometry.coordinates;
 const edges=[];let length=0;
 for(const line of lines)for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i],dx=(b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360),dy=b[1]-a[1],d=Math.hypot(dx,dy);
  if(d>0){edges.push({a,b,d});length+=d;}
 }
 let remaining=length/2;
 for(const {a,b,d} of edges){
  if(remaining<=d){
   const t=remaining/d;
   return {lat:a[1]+(b[1]-a[1])*t,lon:a[0]+(b[0]-a[0])*t,approximate:true,source:"Road segment midpoint"};
  }
  remaining-=d;
 }
 return null;
}

export function observationLocations(records,roads,{from="",to="",withPhotos=true,withoutPhotos=true}={}){
 const byId=new Map(roads.map(r=>["ng911:"+String(r.properties.NGSEGID).trim(),r]));
 const points=[],midpoints=new Map();
 let unplaced=0;
 for(const record of records){
  const visible=record.has_approved_photo===true?withPhotos:withoutPhotos;
  if(!visible)continue;
  if((from&&record.observed_on<from)||(to&&record.observed_on>to))continue;
  const road=byId.get(record.segment_id);
  if(!road){unplaced++;continue;}
  let point=publicPoint(record,road);
  if(!point){
   if(!midpoints.has(road))midpoints.set(road,roadMidpoint(road));
   point=midpoints.get(road);
  }
  if(point)points.push({...point,record,road});
  else unplaced++;
 }
 points.sort((a,b)=>String(b.record.observed_on).localeCompare(String(a.record.observed_on))||String(a.record.id).localeCompare(String(b.record.id)));
 return {points,unplaced};
}

// Group touching icons at this zoom, including records on different roads at
// a crossing. Anchor to the newest actual pin. Each item keeps its own point.
export function groupObservationPins(points,project){
 const groups=[],cells=new Map(),size=44;
 const key=(x,y)=>x+","+y;
 for(const point of points){
  const p=project(point),cx=Math.floor(p.x/size),cy=Math.floor(p.y/size);
  let nearest=null,best=Infinity;
  for(let x=cx-1;x<=cx+1;x++)for(let y=cy-1;y<=cy+1;y++){
   const candidate=cells.get(key(x,y));
   if(!candidate)continue;
   const dx=Math.abs(p.x-candidate.x),dy=Math.abs(p.y-candidate.y);
   if(dx<size&&dy<size&&dx*dx+dy*dy<best){nearest=candidate;best=dx*dx+dy*dy;}
  }
  if(nearest)nearest.items.push(point);
  else{
   const items=[point];cells.set(key(cx,cy),{x:p.x,y:p.y,items});groups.push(items);
  }
 }
 return groups;
}

// Retain the approved-photograph-only API used by older cached map clients.
export function photoLocations(records,roads,options={}){
 const {points}=observationLocations(records,roads,{...options,withoutPhotos:false});
 const groups=new Map();
 for(const {record,road,...point} of points){
  const key=record.segment_id+"|"+(point.source==="Road segment midpoint"?"segment":(point.approximate?"rounded:":"")+point.lat.toFixed(6)+","+point.lon.toFixed(6));
  if(!groups.has(key))groups.set(key,{...point,segmentId:record.segment_id,records:[]});
  groups.get(key).records.push(record);
 }
 return [...groups.values()];
}
