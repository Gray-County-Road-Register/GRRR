// Shared browser payload adapter. No credentials or network access.
export const choices=Object.freeze({
 good:["surface","good","other","Good condition observed."],
 damage:["surface","unknown","other","Road damage observed."],
 drainage:["drainage","unknown","other","Drainage issue observed."],
 traffic:["traffic","unknown","other","Heavy traffic observed."],
 maintenance:["maintenance","unknown","other","Maintenance observed."],
 safety:["safety","unknown","other","Safety issue observed."],
 other:["other","unknown","other",""]
});
export function buildPayload({choice,segmentId,date,position,description,attested,challenge,update_for,update_kind,hasPhoto=false}){
 if(!Object.hasOwn(choices,choice))throw Error("Select an observation type.");
 const [category,condition,activity,fallback]=choices[choice];
 let notes=typeof description==="string"?description.trim():"";
 const link={};
 if(update_for!==undefined||update_kind!==undefined){
  if(typeof update_for!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(update_for)||
    !["update","photo","duplicate","resolved"].includes(update_kind))throw Error("Select a published observation to update.");
  if(update_kind==="photo"&&hasPhoto!==true)throw Error("Attach a photo before suggesting it.");
  if(update_kind==="duplicate"&&!notes)throw Error("Describe which reports are duplicates.");
  if(!notes&&hasPhoto===true)notes="Additional photo of the reported condition.";
  if(!notes)throw Error("Describe the change or attach a photo.");
  link.update_for=update_for;link.update_kind=update_kind;
 }
 if(choice==="other"&&!notes)throw Error("Describe your observation.");
 if(!segmentId||!position?.trim()||!date)throw Error("Confirm the road, position and observation date.");
 if(attested!==true)throw Error("Confirm that this is your own observation.");
 if(typeof challenge!=="string"||!challenge.trim())throw Error("Complete human verification.");
 return {segment_id:segmentId,observed_on:date,category,condition,position:position.trim(),description:notes||fallback,activity,severity:"unknown",attested:true,challenge,website:"",...link};
}
export async function sendObservation(config,payload,fetcher=fetch){
 if(config.intakeEnabled!==true||!config.turnstileSiteKey||typeof config.gatewayUrl!=="string"||!/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\/submit$/i.test(config.gatewayUrl))throw Error("Public intake is not open.");
 const r=await fetcher(config.gatewayUrl,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),cache:"no-store",signal:AbortSignal.timeout(25000)});
 let d;try{d=await r.json()}catch{throw Error("Submission response unavailable; receipt not confirmed. Review before retrying.");}
 if(r.status===202&&["received_pending_review","received_text_only_photo_failed"].includes(d.status))return d.status;
 const messages={unknown_observation:"That report is no longer available. Refresh the list and select the right report.",invalid_update:"Check the selected observation and update details.",possible_duplicate:"A similar observation was already received. To add new information, edit your report or update a matching public report.",unknown_road:"This road is not yet eligible for contributions.",invalid_date:"Check the observation date.",capacity_reached:"Today's submission capacity has been reached.",human_verification_failed:"Human verification expired or failed. Try again.",intake_closed:"Public intake is closed.",rate_limited:"Too many recent requests from this network. Try again later.",gateway_required:"Submission service is unavailable.",gateway_replay:"This request has already been processed. Check before retrying."};
 const error=Error(messages[d.status]||"Receipt not confirmed. Please review before retrying.");
 if(r.status===409&&d.status==="possible_duplicate")error.code="possible_duplicate";
 throw error;
}
