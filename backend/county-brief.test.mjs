import assert from "node:assert/strict";
import {test} from "node:test";
import {countyBrief,meetingWindow,publishedRows,reportRange} from "../county-brief.mjs";
import {COUNTY_RECIPIENTS} from "../county-contact.mjs";

const now=Date.parse("2026-12-18T23:30:00.000Z");
const cycle=meetingWindow(now);
const range=reportRange(cycle,now);
const row=(index,values={})=>({
 id:"00000000-0000-4000-8000-"+String(index).padStart(12,"0"),
 segment_id:"ng911:140000",category:"surface",severity:"unknown",condition:"unknown",
 observed_on:"2026-11-03",published_on:"2026-12-15T06:00:00Z",corrected_at:null,
 has_approved_photo:false,...values
});
const labels=new Map([["ng911:140000",{name:"V Rd",detail:"Near 15 Rd"}]]);
const cfg={url:"https://fixture.invalid",publishableKey:"public",anonJwt:"never-send"};

test("Central time, schedule, rescheduling and early preparation carry forward",()=>{
 assert.deepEqual(cycle,{meeting:"2026-12-31",start:"2026-12-15",end:"2026-12-18",cutoff:0});
 assert.equal(range.from,Date.parse("2026-12-15T06:00:00Z"));
 assert.equal(range.until,now);
 assert.equal(meetingWindow(Date.parse("2026-12-31T05:59:59Z")).meeting,"2026-12-31");
 assert.equal(meetingWindow(Date.parse("2026-12-31T06:00:00Z")).meeting,"2027-01-15");
 assert.equal(meetingWindow(Date.parse("2027-02-02T16:00:00Z")).meeting,"2027-02-16");
 assert.equal(meetingWindow(Date.parse("2027-01-01T16:00:00Z"),"2027-01-02").start,"2026-12-15");
 const later=Date.parse("2027-01-13T17:00:00Z");
 const next=meetingWindow(later,"",now);
 assert.equal(next.meeting,"2027-01-15");
 assert.equal(reportRange(next,later).from,now);
 assert.equal(meetingWindow(later,"2026-12-15",now).cutoff,0);
 for(const x of [{end:"2026-12-20"},{end:"2026-12-14"},{meeting:"2026-12-18"},{start:"2026-02-30"}])
  assert.throws(()=>reportRange({...cycle,...x},now));
 for(const [day,hours] of [["2026-03-08",23],["2026-11-01",25]]){
  const d=reportRange({...cycle,start:day,end:day},now);
  assert.equal(d.until-d.from,hours*3600000);
 }
});

test("publication and correction times count unique current records with no private fields",()=>{
 const a=row(1,{corrected_at:"2026-12-17T18:00:00Z",has_approved_photo:true,description:"PRIVATE",position:"PRIVATE",actor:"PRIVATE"});
 const b=row(2,{published_on:"2026-11-05T06:00:00Z",corrected_at:"2026-12-18T23:29:59Z",category:"safety"});
 const probe=row(3,{published_on:new Date(now).toISOString()});
 const old=row(4,{published_on:"2026-12-15T05:59:59Z"});
 const report=countyBrief([a,b,probe,old],labels,range);
 assert.equal(report.total,2);assert.equal(report.added,1);assert.equal(report.photos,1);assert.equal(report.sections,1);
 assert(report.full.includes(a.id)&&report.full.includes(b.id));
 assert(!report.full.includes(old.id)&&!report.full.includes(probe.id)&&!report.full.includes("PRIVATE"));
 assert(report.full.includes("V Rd · Near 15 Rd")&&report.full.indexOf(b.id)<report.full.indexOf(a.id));
 assert.equal(countyBrief([probe],labels,{...range,from:now,until:now+1000}).total,1);
 assert.match(countyBrief([],labels,range).body,/No new or updated/);
 assert.throws(()=>countyBrief([row(1,{corrected_at:"x"})],labels,range));
});

test("reviewable mailto and full text export remain usable with large reports",()=>{
 const long=Array.from({length:140},(_,i)=>row(i+1));
 const report=countyBrief(long,labels,range);
 const url=new URL(report.url);
 assert.equal(url.protocol,"mailto:");assert.equal(url.pathname,COUNTY_RECIPIENTS.to);
 assert.equal(url.searchParams.get("cc"),COUNTY_RECIPIENTS.cc);
 assert.equal(url.searchParams.get("body"),report.body);
 assert.deepEqual([...url.searchParams.keys()],["cc","subject","body"]);
 assert(report.url.length<=1800&&report.full.length>1800);
 assert(report.full.includes(long.at(-1).id));assert(report.body.includes("Full list"));
});

test("read only paged public data, fail closed on HTTP, cursor or incomplete responses",async()=>{
 const pages=[[row(1)],[row(2)],[]];
 const out=await publishedRows(cfg,async(address,opts)=>{
  const url=new URL(address),index=3-pages.length;
  assert.equal(url.pathname,"/rest/v1/grrr_published");
  assert(!/position|description|flags|reason|actor/.test(address));
  assert(url.searchParams.get("select").includes("corrected_at"));
  assert.equal(url.searchParams.get("id"),index?"gt."+row(index).id:null);
  assert.deepEqual(opts.headers,{apikey:"public"});assert.equal(opts.credentials,"omit");
  return Response.json(pages.shift());
 });
 assert.equal(out.length,2);
 await assert.rejects(publishedRows(cfg,async()=>Response.json([row(1)])));
 await assert.rejects(publishedRows(cfg,async()=>Response.json({},{status:500})));
 await assert.rejects(publishedRows(cfg,async()=>Response.json({})));
});
