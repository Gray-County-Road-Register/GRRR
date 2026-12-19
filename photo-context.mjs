// The camera request is a hint. Some browsers offer existing files instead.
// The modification time may veto a stale pick, but never supplies the capture date.
export function photoContext({cameraStarted,selectedAt,modified,captureDate,today}){
 const fresh=Number.isFinite(cameraStarted)&&cameraStarted>0&&
  modified>=cameraStarted-5000&&modified<=selectedAt+5000&&
  selectedAt>=cameraStarted&&selectedAt-cameraStarted<10*60*1000&&
  (!captureDate||captureDate===today);
 const date=captureDate?(captureDate>="1900-01-01"&&captureDate<=today?captureDate:""):fresh?today:"";
 return {date,fresh};
}

// Distances are in metres. Require a choice near junctions or with a poor fix.
// Keep the same outer 200 m limit used by manual GPS suggestions.
export function photoRoads(sorted,accuracy){
 if(Number.isFinite(accuracy)&&accuracy>200)return {options:[],automatic:false};
 const first=sorted[0]?.distance;
 if(!(first<=200))return {options:[],automatic:false};
 const range=Math.max(10,Number.isFinite(accuracy)?accuracy:0);
 const options=sorted.filter(hit=>hit.distance<=Math.min(200,first+range)).slice(0,6);
 return {options,automatic:first<=35&&range<=50&&options.length===1};
}
