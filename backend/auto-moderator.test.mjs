import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const source=readFileSync(new URL("../moderator.js",import.meta.url),"utf8");
const label=runInNewContext(source.slice(source.indexOf("function reviewLabel("),source.indexOf("function recordCard("))+"\nreviewLabel");

test("moderators see the reason a pending report needs attention",()=>{
 const reasons={manual:/manual/,linked:/update/,flags:/flags/,date:/date/,location:/location/,
  text:/wording/,duplicate:/duplicate/,limited:/limit/,error:/could not finish/};
 for(const [auto_review,expected] of Object.entries(reasons)){
  assert.match(label({status:"pending",auto_review}),expected);
  assert.equal(label({status:"published",auto_review}),"");
 }
});

test("only automatically published reports can carry a spot check label",()=>{
 const row={status:"published",auto_review:"published"};
 assert.equal(label(row),"Published automatically");
 assert.match(label({...row,audit_sample:true}),/spot check/);
 assert.equal(label({...row,audit_sample:"false"}),label(row));
 assert.equal(label({...row,status:"pending",audit_sample:true}),"");
 for(const status of ["published","pending"]){
  for(const auto_review of [undefined,null,"unknown","__proto__","<img src=x>"]){
   assert.equal(label({status,auto_review,audit_sample:true}),"");
  }
 }
});

test("the empty pending queue offers photo review without fetching images or making a decision",async()=>{
 const queue={children:[],append(...items){this.children.push(...items);}};
 const requests=[],tabs=[];
 const load=runInNewContext(source.slice(source.indexOf("async function load("),source.indexOf("function navigate("))+"\nload",{
  $:id=>id==="queue"?queue:{},say(){},showTab(){queue.children=[];},cap:s=>s,
  endpoint:"reports",photos:"photos",el:(tag,text)=>({tag,text}),button:(text,cls,click)=>({text,click}),
  request:async(path,body)=>{requests.push([path,body.action]);return {records:[]};},
  navigate:tab=>tabs.push(tab)
 });
 await load("pending");
 assert.deepEqual(requests,[["reports","records"]]);
 assert.deepEqual(tabs,[]);
 queue.children.find(item=>item.click).click();
 assert.deepEqual(tabs,["photos"]);
 await load("published");
 assert.ok(!queue.children.some(item=>item.click));
});
