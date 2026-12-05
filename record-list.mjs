export function visibleRecords(records,{query="",category="",photos=false,sort="newest",roadName=r=>r.segment_id}={}){
 const q=query.trim().toLowerCase(),conditionOrder={poor:0,fair:1,good:2,unknown:3};
 const filtered=records.filter(r=>(!category||r.category===category)&&(!photos||r.has_approved_photo===true)&&(!q||[roadName(r),r.segment_id,r.description,r.position,r.category,r.condition,r.activity].some(v=>String(v??"").toLowerCase().includes(q))));
 const newest=(a,b)=>String(b.observed_on).localeCompare(String(a.observed_on))||String(b.published_on).localeCompare(String(a.published_on))||String(a.id).localeCompare(String(b.id));
 return filtered.sort((a,b)=>{let d=0;switch(sort){case "oldest":d=String(a.observed_on).localeCompare(String(b.observed_on));break;case "road":d=roadName(a).localeCompare(roadName(b));break;case "condition":d=(conditionOrder[a.condition]??3)-(conditionOrder[b.condition]??3);break;case "category":d=String(a.category).localeCompare(String(b.category));break;case "published":d=String(b.published_on).localeCompare(String(a.published_on));break;}return d||newest(a,b);});
}
