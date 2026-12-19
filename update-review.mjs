// Only the displayed snapshot may be approved. The server checks it against
// the two locked records and the exact pending image before making any change.
const stock="Additional photo of the reported condition.";
const fields=["segment_id","observed_on","category","condition","activity","severity","position","description"];
export function updateBase(row){
 const keep=row.update_kind==="photo"||row.update_kind==="duplicate"||row.description===stock;
 return keep&&!row.has_draft?row.target:row;
}
export function updateDecision(row,photo){
 const target=row.target;
 if(row.status!=="pending"||!row.update_for||target?.id!==row.update_for||target.status!=="published"||
    !row.version||!target.version||row.id===target.id)return {error:"Refresh to check the original published report."};
 if(photo){
  if(!photo.id||photo.submission_id!==row.id||photo.kind!=="compressed"||photo.parent_status!=="pending"||
     !row.has_pending_photo)return {error:"The photo changed. Refresh to check this update."};
  if(target.has_pending_photo)return {error:"Review the photo already waiting on the published report first."};
 }else if(row.has_pending_photo||row.update_kind==="photo"||row.description===stock){
  return {error:"The pending photo is unavailable. Refresh Photos before approving."};
 }
 const source=updateBase(row);
 if(!fields.every(key=>typeof source[key]==="string"))return {error:"Open the report to check its details."};
 return {source,body:{
  action:"approve_update",id:row.id,version:row.version,status:"pending",target_id:target.id,
  target_version:target.version,photo_id:photo?.id??null,reviewed:true,
  fields:Object.fromEntries(fields.map(key=>[key,source[key]]))
 }};
}
