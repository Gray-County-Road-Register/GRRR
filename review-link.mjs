// A fragment is a navigation hint, never an authorization or a decision.
const idPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function reviewId(hash){
 if(!hash.startsWith("#review="))return null;
 const id=hash.slice(8);
 return idPattern.test(id)?id.toLowerCase():"";
}

export function reviewDestination(id,data){
 const {record,photo}=data??{};
 if(record===null&&photo===null)return "closed";
 if(!idPattern.test(id)||record?.id!==id||!record.version||
    !["pending","published"].includes(record.status)||
    (photo!==null&&(!photo?.id||photo.kind!=="compressed"||
     photo.submission_id!==id||photo.parent_status!==record.status))||
    Boolean(photo)!==Boolean(record.has_pending_photo)){
  throw Error("Couldn’t match this alert to the report and photo. Refresh to try again.");
 }
 if(record.status==="published")return photo?"photos":"published";
 return photo||record.update_for?"pending":"editor";
}
