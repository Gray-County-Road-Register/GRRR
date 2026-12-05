// Public display labels only. Permanent NG911 identifiers never change.
export function buildRoadLabels(roads,plss={}) {
 const name=r=>String(r.properties.LABEL||r.properties.RD||"Unnamed road").trim()||"Unnamed road";
 const key=r=>"ng911:"+String(r.properties.NGSEGID).trim();
 const lines=r=>r.geometry.type==="LineString"?[r.geometry.coordinates]:r.geometry.coordinates;
 const dist=(a,b)=>Math.hypot((a[0]-b[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360),(a[1]-b[1])*111320);
 const norm=s=>s.trim().toLowerCase().replace(/\s+/g," ");
 // Index actual geometry endpoints. Do not treat nearby parallel roads or arbitrary crossings as intersections.
 const grid=new Map(),step=.0003;
 const cell=p=>[Math.floor(p[0]/step),Math.floor(p[1]/step)];
 for(const r of roads)for(const line of lines(r))if(line.length>1)for(const p of [line[0],line.at(-1)]){
   const k=cell(p).join(",");if(!grid.has(k))grid.set(k,[]);grid.get(k).push({p,r});
 }
 function cross(p,r){
  const [x,y]=cell(p),hits=new Map();
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const e of grid.get([x+dx,y+dy].join(","))||[]){
   const n=name(e.r),d=dist(p,e.p);if(key(e.r)===key(r)||norm(n)===norm(name(r))||n==="Unnamed road"||d>15)continue;
   if(!hits.has(n)||hits.get(n)>d)hits.set(n,d);
  }
  return [...hits].sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0]))[0]?.[0]||null;
 }
 const result=new Map(),sort=new Intl.Collator("en",{numeric:true,sensitivity:"base"}),groups=new Map();
 for(const r of roads){
  const ls=lines(r).filter(l=>l.length>1);if(!ls.length)continue;
  const pts=ls.flat(),minX=Math.min(...pts.map(p=>p[0])),maxX=Math.max(...pts.map(p=>p[0])),minY=Math.min(...pts.map(p=>p[1])),maxY=Math.max(...pts.map(p=>p[1]));
  const mid=[(minX+maxX)/2,(minY+maxY)/2],vertical=(maxY-minY)>(maxX-minX)*Math.cos(mid[1]*Math.PI/180);
  const a=ls[0][0],b=ls.at(-1).at(-1),ca=ls.length===1?cross(a,r):null,cb=ls.length===1?cross(b,r):null;
  const n=name(r),g=norm(n),part={id:key(r),name:n,mid,vertical,ca,cb};
  if(!groups.has(g))groups.set(g,[]);groups.get(g).push(part);
 }
 for(const group of groups.values()){
  // Geographic ordering is only a human navigation aid, never a durable identifier.
  const vertical=group.filter(g=>g.vertical).length>=group.length/2;
  group.sort((a,b)=>(vertical?a.mid[1]-b.mid[1]:a.mid[0]-b.mid[0])||(vertical?a.mid[0]-b.mid[0]:a.mid[1]-b.mid[1])||sort.compare(a.id,b.id));
  const proposed=group.map((p,i)=>{
    const section="Section "+(i+1);
    const loc=plss[p.id];const refs=Array.isArray(loc?.refs)?loc.refs:[];
    const grouped=new Map();for(const v of refs){if(!Number.isInteger(v.t)||!Number.isInteger(v.r)||!Number.isInteger(v.s)||v.s<1||v.s>36||!["NE","NW","SE","SW"].includes(v.q))continue;const k="T"+v.t+"S, R"+v.r+"W, Sec. "+v.s;if(!grouped.has(k))grouped.set(k,new Set());grouped.get(k).add(v.q);}
    const cadastral=[...grouped].map(([k,q])=>k+", "+[...q].sort().map(x=>x+"¼").join("/")).join(" / ");
    const fallback=cadastral?"PLSS: "+cadastral:"PLSS unavailable";
    const description=p.ca&&p.cb&&norm(p.ca)!==norm(p.cb)?"Between "+[p.ca,p.cb].sort(sort.compare).join(" and "):p.ca||p.cb?"Near "+(p.ca||p.cb):fallback;
    return {...p,description,section};
  });
  const counts=new Map();for(const p of proposed)counts.set(p.description,(counts.get(p.description)||0)+1);
  for(const p of proposed){
    const detail=p.description&&counts.get(p.description)>1?p.description+" · "+Math.abs(p.mid[1]).toFixed(5)+"°N, "+Math.abs(p.mid[0]).toFixed(5)+"°W":p.description;
    result.set(p.id,{name:p.name,detail,display:p.name+(detail?" · "+detail:"")});
  }
 }
 return result;
}
