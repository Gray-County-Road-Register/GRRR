// Only use public, moderator-reviewed positions. Never reconstruct private GPS.
export function photoLocations(records,roads,{from='',to=''}={}){
 const byId=new Map(roads.map(r=>["ng911:"+String(r.properties.NGSEGID).trim(),r])),groups=new Map();
 function position(r,road){
  const lines=road.geometry.type==="LineString"?[road.geometry.coordinates]:road.geometry.coordinates;
  const edges=[];let length=0;
  for(const line of lines)for(let i=1;i<line.length;i++){
   const a=line[i-1],b=line[i],dx=(b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360),dy=b[1]-a[1],d=Math.hypot(dx,dy);
   if(d>0){edges.push({a,b,d});length+=d;}
  }
  if(!length)return null;
  const m=String(r.position||"").trim().match(/^(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)\s*\((Photo GPS|Current location|Manual pin)\)$/);
  if(m){const lat=Number(m[1]),lon=Number(m[2]);if(Math.abs(lat)<=90&&Math.abs(lon)<=180){
   let nearest=Infinity;const sx=111320*Math.cos(lat*Math.PI/180),sy=111320;
   for(const {a,b} of edges){const ax=(a[0]-lon)*sx,ay=(a[1]-lat)*sy,dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*sy,t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1)));nearest=Math.min(nearest,Math.hypot(ax+t*dx,ay+t*dy));}
   if(nearest<=200)return {lat,lon,approximate:false,source:m[3]};
  }}
  let remaining=length/2;
  for(const {a,b,d} of edges){if(remaining<=d){const t=remaining/d;return {lat:a[1]+(b[1]-a[1])*t,lon:a[0]+(b[0]-a[0])*t,approximate:true,source:"Road segment midpoint"};}remaining-=d;}
  return null;
 }
 for(const r of records){if(r.has_approved_photo!==true||from&&r.observed_on<from||to&&r.observed_on>to)continue;const road=byId.get(r.segment_id);if(!road)continue;const p=position(r,road);if(!p)continue;
  const key=r.segment_id+"|"+(p.approximate?"segment":p.lat.toFixed(6)+","+p.lon.toFixed(6));if(!groups.has(key))groups.set(key,{...p,segmentId:r.segment_id,records:[]});groups.get(key).records.push(r);
 }
 return [...groups.values()].map(g=>({...g,records:g.records.sort((a,b)=>String(b.observed_on).localeCompare(String(a.observed_on))||String(a.id).localeCompare(String(b.id)))}));
}
