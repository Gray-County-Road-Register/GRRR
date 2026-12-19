// Read public fields only. This module never receives a moderator access token.
import {COUNTY_RECIPIENTS} from "./county-contact.mjs";
import {buildRoadLabels} from "./road-labels.mjs";

const calendar="https://www.grayco.org/meetings";
const registry="https://gray-county-road-register.github.io/GRRR/#explore";
const storageKey="grrr.countyBrief.coveredUntil.v1";
const clock=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const types={safety:"Safety",surface:"Surface",drainage:"Drainage",maintenance:"Maintenance",traffic:"Traffic",improvement:"Improvement",other:"Other"};
// Published county calendar checked Dec 18, 2026. Dates can move. Keep the
// schedule link and manual override usable beyond the last confirmed cycle.
const listed=[
 "2026-11-16","2026-12-01","2026-12-15","2026-12-31",
 "2027-01-15","2027-01-29","2027-02-16","2027-02-26","2027-03-15","2027-03-31",
 "2027-04-15","2027-04-30","2027-05-14","2027-05-28","2027-06-15",
 "2027-07-15","2027-07-30","2027-08-16","2027-08-31","2027-09-15","2027-09-30",
 "2027-10-15","2027-10-29","2027-11-15","2027-11-30","2027-12-15","2027-12-31"
];
// A midyear gap in the published schedule gets a clearly marked suggestion.
const dates=[...listed,"2027-06-30"].sort();
const dayOK=d=>typeof d==="string"&&/^\d{4}-\d\d-\d\d$/.test(d)&&d>="1900-01-01"&&d<"9999-12-31"&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const central=t=>{
 const p=Object.fromEntries(clock.formatToParts(t).map(({type,value})=>[type,value]));
 return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute+":"+p.second;
};
const show=t=>central(t).replace("T"," ")+" CT";
const localDay=t=>central(t).slice(0,10);
// Central midnight may have a different UTC offset than the current time.
function midnight(day){
 const trial=Date.parse(day)+6*3600000;
 return trial+(Date.parse(day)-Date.parse(central(trial)+"Z"));
}
export function meetingWindow(now,meeting="",cutoff=0){
 const today=localDay(now);
 if(!meeting)meeting=dates.find(d=>d>today&&d<=shift(today,21))||shift(today,14);
 if(!dayOK(meeting))throw Error("Select a commission meeting date.");
 // A meeting moved by a day or two replaces that date in this cycle.
 const prior=dates.filter(d=>d<=shift(meeting,-7)&&d>=shift(meeting,-23)).at(-1);
 const lastDay=shift(meeting,-1),end=lastDay<today?lastDay:today;
 const reuse=Number.isFinite(cutoff)&&cutoff>0&&cutoff<midnight(meeting)&&cutoff<=now;
 const start=reuse?localDay(cutoff):prior&&prior<=end?prior:shift(end,-13);
 return {meeting,start,end,cutoff:reuse?cutoff:0};
}
export function reportRange({meeting,start,end,cutoff=0},now){
 if(![meeting,start,end].every(dayOK)||start>end||end>=meeting||end>localDay(now))
  throw Error("Choose a valid range ending today or earlier and before the meeting.");
 const from=cutoff&&localDay(cutoff)===start?cutoff:midnight(start);
 const until=Math.min(now,midnight(shift(end,1)));
 if(from>=until)throw Error("Choose a period after the previous cutoff.");
 return {meeting,from,until};
}

export async function publishedRows(cfg,fetcher=fetch){
 const rows=[],ids=new Set();
 let cursor="";
 for(;;){
  const p=new URLSearchParams({
   select:"id,segment_id,observed_on,published_on,corrected_at,category,severity,condition,has_approved_photo",
   order:"id.asc",limit:"500"
  });
  if(cursor)p.set("id","gt."+cursor);
  const r=await fetcher(cfg.url+"/rest/v1/grrr_published?"+p,{
   headers:{apikey:cfg.publishableKey},cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(20000)
  });
  if(!r.ok)throw Error("Published observations unavailable. Try again.");
  const page=await r.json();
  if(!Array.isArray(page))throw Error("Invalid published response.");
  if(!page.length)return rows;
  for(const row of page){
   if(!uuid.test(row?.id)||ids.has(row.id)||row.id<=cursor)throw Error("Published record list changed. Try again.");
   ids.add(row.id);rows.push(row);
  }
  cursor=page.at(-1).id;
 }
}

const mailLink=(subject,body)=>"mailto:"+COUNTY_RECIPIENTS.to+"?cc="+encodeURIComponent(COUNTY_RECIPIENTS.cc)+"&subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(body);
const clean=s=>String(s||"").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g," ").trim().slice(0,170);
const count=(n,word)=>n+" "+word+(n===1?"":"s");
export function countyBrief(rows,labels,{meeting,from,until}){
 const items=[];
 for(const r of rows){
  const published=Date.parse(r.published_on),updated=r.corrected_at==null?null:Date.parse(r.corrected_at);
  if(!Number.isFinite(published)||updated!==null&&!Number.isFinite(updated)||!dayOK(r.observed_on)||!uuid.test(r.id))throw Error("Check the dates and identifiers of published reports.");
  const isNew=published>=from&&published<until,changed=updated!==null&&updated>=from&&updated<until;
  if(!isNew&&!changed)continue;
  const road=labels.get(r.segment_id);
  const name=clean(road?.name||r.segment_id),detail=clean(road?.detail?.split(" · ")[0]);
  const section=name+(detail&&!detail.startsWith("PLSS")?" · "+detail:"");
  const category=Object.hasOwn(types,r.category)?types[r.category]:types.other;
  const condition=["poor","fair","good"].includes(r.condition)?" · "+r.condition:"";
  const priority=r.severity==="severe"?0:r.category==="safety"?1:2;
  const line=section+" | "+category+(priority===0?" · severe":"")+condition+" | "+r.observed_on+(isNew?"":" | updated")+(r.has_approved_photo===true?" | photo":"");
  items.push({id:r.id,segment:r.segment_id,category,isNew,priority,line,photo:r.has_approved_photo===true});
 }
 items.sort((a,b)=>a.priority-b.priority||a.line.localeCompare(b.line,"en",{numeric:true})||a.id.localeCompare(b.id));
 const added=items.filter(i=>i.isNew).length,photos=items.filter(i=>i.photo).length;
 const sections=new Set(items.map(i=>i.segment)).size;
 const byType=Object.values(types).map(t=>[t,items.filter(i=>i.category===t).length]).filter(([,n])=>n).map(([t,n])=>t+" "+n).join(" · ");
 const subject="Gray County road observations for "+meeting;
 const summary=[
  "Dear Public Works Administrator and County Clerk,","",
  "Please share this road summary with the commissioners before the "+meeting+" meeting.",
  "Publication window from "+show(from)+" up to "+show(until)+".","",
  items.length?added+" new and "+(items.length-added)+" updated across "+count(sections,"road section")+". "+count(photos,"record")+" with approved photos.":"No new or updated observations were published during this period.",
  ...(byType?[byType]:[]),
  "Each published record counts once. These community observations may have changed since the dates shown."
 ];
 const footer=["","Public map and photos",registry,"","Thank you."];
 const heading=["","Road section | category | date observed"];
 const details=items.flatMap(i=>[i.line,"GRRR "+i.id]);
 const full=[...summary,...(items.length?heading:[]),...details,...footer].join("\r\n");
 // Keep mailto short on mobile. Never silently truncate the report.
 let body=full;
 if(mailLink(subject,body).length>1800){
  const lines=[];
  for(const item of items){
   const candidate=[...summary,...heading,...lines,item.line,"Full list available in the registry.",...footer].join("\r\n");
   if(mailLink(subject,candidate).length>1800)break;
   lines.push(item.line);
  }
  body=[...summary,...(lines.length?heading:[]),...lines,...(lines.length<items.length?["Full list available in the registry."]:[]),...footer].join("\r\n");
 }
 return {subject,full,body,url:mailLink(subject,body),total:items.length,added,photos,sections,until};
}

function readCutoff(){
 try{const d=Number(localStorage.getItem(storageKey));return Number.isFinite(d)&&d>0&&d<=Date.now()?d:0;}
 catch{return 0;}
}
const node=(tag,text,id)=>{
 const el=document.createElement(tag);
 if(text)el.textContent=text;
 if(id)el.id="brief-"+id;
 return el;
};
const button=(label,id,action)=>{
 const b=node("button",label,id);b.type="button";b.className="secondary";b.addEventListener("click",action);return b;
};
export function mountCountyBrief(host,cfg){
 const panel=node("details"),summary=node("summary","County report"),form=node("form"),schedule=node("p"),link=node("a","Check county dates");
 link.href=calendar;link.target="_blank";link.rel="noopener noreferrer";
 schedule.append("Confirm the date before each meeting. ",link);
 const controls=node("div");controls.className="brief-dates";
 const date=(name,id)=>{
  const l=node("label",name),i=node("input","",id);
  i.type="date";i.required=true;l.append(i);controls.append(l);return i;
 };
 const meeting=date("Commission meeting","meeting"),start=date("From","start"),end=date("Through","end");
 const hint=node("p"),error=node("p","","status"),output=node("div","","output"),generate=node("button","Prepare report","create");
 error.setAttribute("role","status");hint.className="help";generate.type="submit";output.hidden=true;
 const resume=node("input");resume.type="checkbox";resume.id="brief-resume";
 const carry=node("label");carry.className="review-check";
 const last=node("span");carry.append(resume,last);
 let epoch=0,cutoff=0,labels;
 function invalidate(){
  epoch++;output.replaceChildren();output.hidden=true;error.textContent="";generate.disabled=false;
 }
 function suggest(value){
  invalidate();
  if(value&&!dayOK(value))return;
  const range=meetingWindow(Date.now(),value,readCutoff());
  meeting.value=range.meeting;start.value=range.start;end.value=range.end;
  cutoff=range.cutoff;resume.checked=!!cutoff;carry.hidden=!cutoff;
  last.textContent=cutoff?"Continue from "+show(cutoff)+" on this device":"";
  hint.textContent=(listed.includes(range.meeting)?"":"Suggested date. Verify against the county calendar. ")+
   "Counts each public record once by publication date or latest correction. Dates use Central time. Today ends when you prepare the report.";
 }
 meeting.addEventListener("input",()=>{invalidate();if(dayOK(meeting.value))suggest(meeting.value);});
 for(const i of [start,end])i.addEventListener("input",()=>{invalidate();if(i===start)resume.checked=false;});
 resume.addEventListener("change",()=>{
  invalidate();
  start.value=meetingWindow(Date.now(),meeting.value,resume.checked?cutoff:0).start;
 });
 const prev=button("Previous meeting","previous",()=>{
  if(dayOK(meeting.value))suggest(dates.filter(d=>d<=shift(meeting.value,-7)&&d>=shift(meeting.value,-23)).at(-1)||shift(meeting.value,-14));
 });
 const next=button("Upcoming meeting","next",()=>suggest(""));
 const actions=node("div");actions.className="brief-actions";actions.append(prev,next);
 form.append(schedule,controls,carry,actions,hint,generate);
 panel.append(summary,form,error,output);host.replaceChildren(panel);
 suggest("");
 form.addEventListener("submit",async ev=>{
  ev.preventDefault();invalidate();
  const current=epoch;
  try{
   const range=reportRange({meeting:meeting.value,start:start.value,end:end.value,cutoff:resume.checked?cutoff:0},Date.now());
   generate.disabled=true;error.textContent="Loading published observations…";
   const rows=await publishedRows(cfg);
   if(current!==epoch)return;
   if(!labels){
    try{
     const data=await fetch("data/gray-roads.geojson",{signal:AbortSignal.timeout(15000)});
     if(!data.ok)throw Error();
     labels=buildRoadLabels((await data.json()).features);
    }catch{labels=new Map();}
   }
   if(current!==epoch)return;
   const report=countyBrief(rows,labels,range);
   error.textContent=labels.size?"":"Road labels unavailable. Using section IDs.";
   const preview=node("pre",report.body,"preview");preview.tabIndex=0;preview.setAttribute("aria-label","County email preview");
   const info=node("p","To Public Works ("+COUNTY_RECIPIENTS.to+"), copy to County Clerk ("+COUNTY_RECIPIENTS.cc+").");
   const send=node("a","Open email draft","email");send.href=report.url;
   const copy=button("Copy full report","copy",async()=>{
    try{await navigator.clipboard.writeText(report.full);if(current===epoch)error.textContent="Full report copied.";}
    catch{if(current===epoch){
     let field=output.querySelector("#brief-manual-copy");
     if(!field){field=node("textarea","","manual-copy");field.readOnly=true;field.rows=5;field.value=report.full;field.setAttribute("aria-label","Full report for manual copying");row.after(field);}
     field.focus();field.select();error.textContent="Use Copy on the selected full report.";
    }}
   });
   const download=button("Download full report","download",()=>{
    const a=node("a");a.download="GRRR-"+range.meeting+".txt";
    a.href=URL.createObjectURL(new Blob([report.full],{type:"text/plain;charset=utf-8"}));
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
   });
   const row=node("div");row.className="brief-actions";row.append(send,copy,download);
   const note=node("p","Review and send in your email app. Your sending address will be visible to the county.");
   if(report.full!==report.body)note.prepend("The draft is shortened for mobile. Copy or attach the full report yourself. ");
   const mark=button("Save cutoff after sending","sent",()=>{
    if(current!==epoch||!confirm("Have you sent this report? Save its cutoff on this device for the next report."))return;
    try{
     if(readCutoff()>=report.until){error.textContent="This device already has an equal or later cutoff.";return;}
     localStorage.setItem(storageKey,String(report.until));mark.disabled=true;
     error.textContent="Saved through "+show(report.until)+" on this device.";
    }catch{error.textContent="Could not save on this device. Set the next start date manually.";}
   });
   output.append(node("h3",report.subject),info,preview,note,row,mark);output.hidden=false;
  }catch(e){if(current===epoch)error.textContent=e.name==="Error"?e.message:"Could not prepare the report. Check the connection and retry.";}
  finally{if(current===epoch)generate.disabled=false;}
 });
 return {invalidate,reset(){invalidate();host.replaceChildren();}};
}
