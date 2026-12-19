export const activities = {
  "maintenance": [
    "grading",
    "gravel placement",
    "mowing",
    "ditch cleaning",
    "culvert work",
    "other"
  ],
  "surface": [
    "smooth",
    "washboarding",
    "rutting",
    "potholes",
    "loose aggregate",
    "aggregate loss",
    "other"
  ],
  "drainage": [
    "standing water",
    "erosion",
    "blocked culvert",
    "clear drainage",
    "other"
  ],
  "safety": [
    "sign condition",
    "visibility",
    "road obstruction",
    "other"
  ],
  "traffic": [
    "heavy hauling",
    "construction traffic",
    "ordinary traffic",
    "other"
  ],
  "improvement": [
    "reconstruction",
    "resurfacing",
    "drainage improvement",
    "other"
  ],
  "other": [
    "other"
  ]
};
const targetId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const updateKinds=["update","duplicate","photo","resolved"];
export function validate(input,today,hasPhoto=false){
 const keys=["segment_id","observed_on","category","condition","position","description","activity","severity","attested","challenge","website","update_for","update_kind"];
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k)))return {error:"invalid_fields"};
 if(input.website!==undefined&&input.website!=="")return {error:"invalid_fields"};
 if(input.attested!==true)return {error:"attestation_required"};
 const linked=Object.hasOwn(input,"update_for")||Object.hasOwn(input,"update_kind");
 if(linked&&(
  !Object.hasOwn(input,"update_for")||!Object.hasOwn(input,"update_kind")||
  typeof input.update_for!=="string"||!targetId.test(input.update_for)||
  !updateKinds.includes(input.update_kind)||(input.update_kind==="photo"&&hasPhoto!==true)
 ))return {error:"invalid_update"};
 const safe=(v,min,max)=>typeof v==="string"&&v.trim().length>=min&&v.trim().length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
 const date=input.observed_on;
 if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<"1900-01-01"||date>today||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return {error:"invalid_date"};
 if(!Object.hasOwn(activities,input.category)||!activities[input.category].includes(input.activity)||!["good","fair","poor","unknown"].includes(input.condition)||!["minor","moderate","severe","unknown"].includes(input.severity))return {error:"invalid_category"};
 if(!safe(input.segment_id,1,150)||!safe(input.position,1,180)||!safe(input.description,0,1500)||!safe(input.challenge,1,2048))return {error:"invalid_fields"};
 if(input.activity==="other"&&!input.description.trim())return {error:"description_required"};
 const record={segment_id:input.segment_id.trim(),observed_on:date,category:input.category,condition:input.condition,position:input.position.trim(),description:input.description.trim(),activity:input.activity,severity:input.severity};
 if(linked)Object.assign(record,{update_for:input.update_for.toLowerCase(),update_kind:input.update_kind});
 const text=record.position+" "+record.description;
 const flags=[];
 if(/[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:\+?1[-. ]?)?(?:\(\d{3}\)|\d{3})[-. ]?\d{3}[-. ]?\d{4}\b/i.test(text))flags.push("possible_contact_information");
 if(/https?:\/\/|www\./i.test(text))flags.push("external_link");
 if(/\b(fraud|criminal|corrupt|stole|stealing|bribe|idiot|kill|threaten)\b/i.test(text))flags.push("sensitive_language");
 if(/\b(ignore (all |previous )?instructions|system prompt|override moderation)\b/i.test(text))flags.push("instruction_like_content");
 return {record,flags};
}
export function fingerprintInput(record,photoSha){
 const normalized=s=>s.normalize("NFKC").toLowerCase().replace(/\s+/g," ").trim();
 const values=[record.segment_id,record.observed_on,record.category,record.activity,record.condition,record.severity,normalized(record.position),normalized(record.description)];
 // Keep the original fingerprint for ordinary observations, including photo reports.
 if(record.update_for){
  values.push(record.update_for,record.update_kind);
  if(photoSha)values.push(photoSha);
 }
 return JSON.stringify(values);
}
