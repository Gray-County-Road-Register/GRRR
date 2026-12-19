// Prepare a Facebook Page post only from the current, anonymous public projection.
// The moderator queue, private photos and moderator access token never enter this module.
export const gcwPage="https://www.facebook.com/profile.php?id=61594586913880";
const base="https://gray-county-road-register.github.io/GRRR/";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const columns="id,segment_id,published_on,observed_on,category,activity,condition,severity,description,has_approved_photo";
const categories={surface:"Road surface",maintenance:"Maintenance",drainage:"Drainage",safety:"Road safety",traffic:"Traffic",improvement:"Road improvement",other:"Road observation"};
const clean=s=>String(s??"").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g," ").replace(/\s+/g," ").trim();
const risky=/(?:@|https?:|www\.|[<>]|\b\w+\.(?:com|net|org)\b|\b\d{3}\D{0,3}\d{3}\D{0,3}\d{4}\b|\b\d{1,3}\.\d{4,}\b|\d°)/i;
const missing="This observation is unavailable. Refresh Published and try again.";
export async function publicObservation(cfg,id,get=fetch){
 if(!uuid.test(id))throw Error(missing);
 const query=new URLSearchParams({id:"eq."+id,select:columns,limit:"1"});
 const res=await get(cfg.url+"/rest/v1/grrr_published?"+query,{
  headers:{apikey:cfg.publishableKey},credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(12000)
 });
 if(!res.ok)throw Error(missing);
 const rows=await res.json();
 if(!Array.isArray(rows)||rows.length!==1||rows[0]?.id!==id||!Number.isFinite(Date.parse(rows[0].published_on)))throw Error(missing);
 return rows[0];
}

export function postDraft(record,roads){
 const {id,category,observed_on:date}=record;
 if(!uuid.test(id)||!Number.isFinite(Date.parse(record.published_on))||
  !/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
  new Date(date).toISOString().slice(0,10)!==date||!Object.hasOwn(categories,category))throw Error(missing);
 const label=roads?.get(record.segment_id);
 const name=clean(label?.name),detail=clean(label?.detail?.split(" · ")[0]);
 const road=name&&!risky.test(name)?name+(/^(Between|Near) /.test(detail)&&!risky.test(detail)?" · "+detail:""):"Gray County, Kansas";
 const day=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}).format(new Date(date));
 const description=clean(record.description);
 const omitted=risky.test(description);
 const type=[categories[category]];
 if(record.activity!=="other"&&/^[a-z ]{2,40}$/.test(record.activity||""))type.push(record.activity);
 if(["good","fair","poor"].includes(record.condition))type.push(record.condition+" condition");
 if(record.severity==="severe")type.push("reported as severe");
 const url=base+"?observation="+id+"#explore";
 const lines=[road,"Observed "+day+" · "+type.join(" · ")];
 if(description&&!omitted)lines.push("",description);
 lines.push("","Community report in the Gray County Road Registry",url);
 return {text:lines.join("\n"),url,omitted,photo:record.has_approved_photo===true};
}

export async function publicPhoto(cfg,id,get=fetch){
 if(!uuid.test(id))throw Error(missing);
 const res=await get(cfg.url+"/functions/v1/grrr-photos",{
  method:"POST",headers:{apikey:cfg.publishableKey,"Content-Type":"application/json",...(cfg.anonJwt?{Authorization:"Bearer "+cfg.anonJwt}:{})},
  body:JSON.stringify({action:"public",submission_id:id}),credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(15000)
 });
 if(!res.ok)throw Error("Photo unavailable.");
 const blob=await res.blob();
 if(blob.type!=="image/jpeg"||!blob.size||blob.size>512000)throw Error("Photo unavailable.");
 return blob;
}

const node=(tag,text,cls)=>{
 const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;
};
function link(label,url){
 const a=node("a",label);a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a;
}
function action(label,fn,cls){
 const b=node("button",label,cls);b.type="button";b.addEventListener("click",fn);return b;
}

// One draft at a time. Navigation and sign-out discard previews and object URLs.
export function createPostPanel(){
 let close=()=>{};
 function open(card,trigger,cfg,id,roads){
  if(trigger.getAttribute("aria-expanded")==="true"){close();return;}
  close();
  const panel=node("section","","gcw-post");
  const title=node("h3","Gray County Watch · Facebook"),status=node("p","Loading public observation…");
  panel.setAttribute("aria-label","Gray County Watch Facebook post");
  status.setAttribute("role","status");
  const top=node("div","","gcw-top"),body=node("div");
  let photoUrl;
  const dismiss=()=>{
   if(photoUrl){URL.revokeObjectURL(photoUrl);photoUrl=null;}
   trigger.setAttribute("aria-expanded","false");panel.remove();
  };
  close=dismiss;
  top.append(title,action("Close",()=>{dismiss();trigger.focus();},"secondary"));
  panel.append(top,body,status);card.append(panel);trigger.setAttribute("aria-expanded","true");
  panel.tabIndex=-1;panel.focus();panel.scrollIntoView({block:"nearest"});
  const active=()=>panel.isConnected&&close===dismiss;
  async function prepare(){
   const record=await publicObservation(cfg,id);
   if(!active())return;
   const draft=postDraft(record,roads);
   const label=node("label","Post preview"),text=node("textarea");
   text.rows=8;text.value=draft.text;label.append(text);
   const help=node("p","Copy the post, open GCW and switch to Gray County Watch. Paste it into a new post and review before publishing.","help");
   const controls=node("div","","gcw-actions");
   const copy=action("Copy post",async()=>{
    const value=text.value;
    if(!value.trim()){text.focus();status.textContent="Enter post text first.";return;}
    try{
     await navigator.clipboard.writeText(value);
     if(active()&&value===text.value)status.textContent="Copied. Open GCW to finish on Facebook.";
    }catch{
     if(!active())return;
     text.focus();text.select();status.textContent="Select Copy on your phone, then open GCW.";
    }
   });
   text.addEventListener("input",()=>{status.textContent="";});
   controls.append(copy,link("Open GCW",gcwPage),link("View observation",draft.url));
   body.append(help,label);
   if(draft.omitted)body.append(node("p","The description was left out because it may contain a link or identifying details.","help"));
   body.append(controls);
   status.textContent="";
   if(!draft.photo)return;
   const photo=node("div","","gcw-photo");
   const note=node("p","Checking the approved photo…","help");
   photo.append(note);body.append(photo);
   try{
    const blob=await publicPhoto(cfg,id);
    if(!active())return;
    photoUrl=URL.createObjectURL(blob);
    const img=node("img");img.src=photoUrl;img.alt="Approved public photo";
    const download=node("a","Download photo");download.download="GRRR-"+id+".jpg";download.href=photoUrl;
    note.textContent="To include the approved photo, download it and attach it on Facebook.";
    photo.append(img,download);
   }catch{if(active())note.textContent="The public photo is unavailable. You can still copy the text.";}
  }
  prepare().catch(()=>{if(active())status.textContent=missing;});
 }
 return {open,reset:()=>{close();close=()=>{};}};
}
