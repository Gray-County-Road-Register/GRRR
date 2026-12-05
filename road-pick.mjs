// Screen-space road selection: nearest actual centerline, independent of rendered line width.
// At junctions, equally close segments use the currently selected segment, then stable source order.
function pointSegmentDistanceSquared(px,py,ax,ay,bx,by){
 const dx=bx-ax,dy=by-ay,len=dx*dx+dy*dy;
 const t=len?Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/len)):0;
 return (px-ax-t*dx)**2+(py-ay-t*dy)**2;
}
export function pickRoadAtPoint(roads,point,project,radius,preferred=null){
 let best=null,bestD=radius*radius;
 for(const road of roads){
  const g=road.geometry;
  const lines=g.type==="LineString"?[g.coordinates]:g.type==="MultiLineString"?g.coordinates:[];
  for(const line of lines){
   if(line.length<2)continue;
   let a=project(line[0]);
   for(let i=1;i<line.length;i++){
    const b=project(line[i]);
    if(Math.min(a.x,b.x)<=point.x+radius&&Math.max(a.x,b.x)>=point.x-radius&&Math.min(a.y,b.y)<=point.y+radius&&Math.max(a.y,b.y)>=point.y-radius){
     const d=pointSegmentDistanceSquared(point.x,point.y,a.x,a.y,b.x,b.y);
     if(d<bestD||d===bestD&&(!best||road===preferred)){bestD=d;best=road;}
    }
    a=b;
   }
  }
 }
 return best;
}
export function roadPickRadius(pointerType,touchCapable=false){
 return pointerType==="touch"||pointerType==="pen"||(!pointerType&&touchCapable)?32:20;
}
