// User-initiated email to the registry team, not an automatic report or takedown.
export const MODERATION_EMAIL="graycountywatch@protonmail.com";
const single=(value,max)=>String(value??"").replace(/[\u0000-\u001f\u007f]+/g," ").trim().slice(0,max);
export function duplicateReportEmail(record,road){
 if(!record||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(record.id??"")))return null;
 const subject="GRRR — Possible duplicate observation";
 const body=["Dear GRRR moderators,","","I believe the following published observation may duplicate another record. Please review before taking any action.","","Observation ID: "+record.id,"Road: "+single(road,300),"Segment: "+single(record.segment_id,150),"Observed: "+single(record.observed_on,30),"Published: "+single(record.published_on,40),"Category: "+single(record.category,80),"","Matching observation ID or location/date (if known): ","Reason these may be duplicates: ","","Registry: https://gray-county-road-register.github.io/GRRR/"].join("\r\n");
 return "mailto:"+MODERATION_EMAIL+"?subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(body);
}
