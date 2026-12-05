// Approximate horizontal point-to-polyline distance in meters, local equirectangular projection.
export function distanceToRoad(road,lat,lon){
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return Infinity;
 const g=road?.geometry;if(!g||!["LineString","MultiLineString"].includes(g.type))return Infinity;
 const lines=g.type==="LineString"?[g.coordinates]:g.coordinates;
 const sx=111320*Math.cos(lat*Math.PI/180),sy=111320;let best=Infinity;
 for(const line of lines)for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i];if(!a||!b||![a[0],a[1],b[0],b[1]].every(Number.isFinite))continue;
  const ax=(a[0]-lon)*sx,ay=(a[1]-lat)*sy,dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*sy,t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1)));
  best=Math.min(best,Math.hypot(ax+t*dx,ay+t*dy));
 }
 return best;
}
export function sortRoadsByDistance(roads,lat,lon){
 // Input order is the stable tie-breaker (already natural road-name order).
 return roads.map((road,index)=>({road,index,distance:distanceToRoad(road,lat,lon)})).sort((a,b)=>a.distance-b.distance||a.index-b.index);
}
export function formatRoadDistance(m){
 if(!Number.isFinite(m)||m<0)return "Distance unavailable";
 const ft=m/0.3048;
 if(ft<100)return "≈ "+Math.round(ft/10)*10+" ft";
 if(ft<1000)return "≈ "+Math.round(ft/50)*50+" ft";
 return "≈ "+(m/1609.344).toFixed(2)+" mi";
}
