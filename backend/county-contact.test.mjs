import assert from "node:assert/strict";import fs from "node:fs";import {countyEmail,COUNTY_RECIPIENTS} from "../county-contact.mjs";
const x=countyEmail({road:"13 Rd · Between CC Rd and DD Rd",position:"37.5, -100.4 (Photo GPS)",date:"2026-12-05",category:"Road damage",description:"Ruts & loose gravel?\nObserved after rain.",photo:true});const u=new URL(x.url);assert.equal(u.protocol,"mailto:");assert.equal(u.pathname,COUNTY_RECIPIENTS.to);assert.equal(u.searchParams.get("cc"),COUNTY_RECIPIENTS.cc);assert.equal(u.searchParams.get("subject"),x.subject);assert.equal(u.searchParams.get("body"),x.body);assert(x.body.includes("Ruts & loose gravel?"));assert(x.body.includes("attach it separately"));assert(!x.body.includes("published record ID"));const y=countyEmail({road:"Rd\r\nBcc: unknown@example.invalid",description:"?cc=bad@example.invalid&subject=bad",published:true,id:"8a6bbc00-6ce8-49f1-9333-0c7cb53f6162",photo:true});const v=new URL(y.url);assert(!/[\r\n]/.test(v.searchParams.get("subject")));assert.deepEqual([...v.searchParams.keys()],["cc","subject","body"]);assert(y.body.includes("published road observation"));assert(y.body.includes("approved photograph"));assert(!y.body.includes("I personally observed"));const html=fs.readFileSync("index.html","utf8"),app=fs.readFileSync("app.js","utf8");assert(html.includes('id="county-draft-email"'));assert(html.includes('id="county-draft-actions" class="county-contact" hidden'));assert(app.includes('countyEmail({road:displayRoad(state.reportRoad)'));assert(app.includes('countyEmail({road:roadName(r)'));assert(app.includes('removeAttribute("href")'));assert(!/fetch\([^\n]*mailto/.test(app));console.log("PASS: recipients, URI encoding, multiline details, published attribution, photo guidance and draft invalidation");

assert(html.includes('id="submit-and-county" disabled>Submit for review &amp; open email draft'));
assert(html.indexOf('id="submit-and-county"')>html.indexOf('id="submit-observation"'));
assert(app.includes('$("submit-and-county").disabled=disabled'));
assert(app.includes('()=>submitReviewed(false)'));assert(app.includes('()=>submitReviewed(true)'));
const start=app.indexOf("async function submitReviewed("),end=app.indexOf('$("submit-observation").addEventListener("click",()=>submitReviewed(false))',start);
assert(start>=0&&end>start);
const {default:vm}=await import("node:vm");
async function exercise({combined=true,fail=false,guard=false,receipt="received_pending_review"}={}){
 const elements=new Map();const mail=countyEmail({road:"13 Rd",description:"Fixture"}).url;
 function el(id){if(!elements.has(id))elements.set(id,{checked:true,hidden:false,textContent:"",value:"",href:mail,getAttribute(name){return name==="href"?this.href:null;}});return elements.get(id);}
 let sent=0,opened=0,reset=0;
 const sandbox={inlinePhoto:false,showReceipt:()=>{},loadRecords:async()=>{},$:el,intakeReady:true,submitting:false,evidenceBusy:guard,reviewed:{choice:"damage"},challenge:"token",readDraft:()=>({choice:"damage"}),buildPayload:()=>({segment_id:"fixture"}),revision:1,evidenceBlob:null,cfg:{photoEnabled:true},updateSubmit:()=>{},removeEvidence:()=>sandbox.resetReview(),resetReview:()=>{reset++;sandbox.revision++;sandbox.reviewed=null;},sendObservation:async()=>{sent++;if(fail)throw Error("Network failure");return receipt;},window:{location:{set href(v){assert.equal(sent,1);assert.equal(v,mail);opened++;}},turnstile:{reset(){}}},widget:null};
 vm.createContext(sandbox);await vm.runInContext(app.slice(start,end)+"\nsubmitReviewed("+combined+")",sandbox);
 return {sent,opened,reset,status:el("submission-status").textContent,link:el("county-draft-email").href};
}
let result=await exercise();assert.equal(result.sent,1);assert.equal(result.opened,1);assert.equal(result.reset,1);assert.match(result.status,/review it and press Send/);assert.match(result.link,/^mailto:/);
result=await exercise({combined:false});assert.equal(result.sent,1);assert.equal(result.opened,0);
result=await exercise({fail:true});assert.equal(result.sent,1);assert.equal(result.opened,0);assert.match(result.status,/Network failure/);
result=await exercise({guard:true});assert.equal(result.sent,0);assert.equal(result.opened,0);
result=await exercise({receipt:"received_text_only_photo_failed"});assert.equal(result.sent,1);assert.equal(result.opened,1);assert.match(result.status,/photo upload was not confirmed/);
console.log("PASS: paired buttons, single submission, successful receipt before email, rejection/guard handling, partial photo receipt and fallback");
