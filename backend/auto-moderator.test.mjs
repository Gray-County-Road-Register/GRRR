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

const fixture={id:"11111111-1111-4111-8111-111111111111",status:"pending",category:"other",
 description:"The ditch is blocked by leaves.",analysis:{reason:"detail",category:"drainage",
 description:"Blocked ditch.",possible_duplicate:true,related_id:"22222222-2222-4222-8222-222222222222"}};
const hints=source.slice(source.indexOf("function relatedReport("),source.indexOf("function recordCard("));
const helpers={ref:id=>"Report "+id.slice(0,8),cap:s=>s[0].toUpperCase()+s.slice(1)};
test("pending suggestions are advisory even for reports predating automatic review",()=>{
 const hint=runInNewContext(hints+"\nanalysisHint",helpers);
 const row=structuredClone(fixture);
 assert.match(hint(row),/Possible duplicate of Report 22222222.*Suggested category.*Drainage/);
 assert.doesNotMatch(hint(row),/Blocked ditch/);
 assert.match(hint(row,true),/full description.*Suggested wording.*Blocked ditch/);
 assert.deepEqual(row,fixture);
 assert.equal(hint({...row,status:"published"},true),"");
 assert.equal(hint({...row,analysis:null},true),"");
 assert.doesNotMatch(hint({...row,update_for:row.analysis.related_id},true),/duplicate|Report/);
 assert.doesNotMatch(hint({...row,analysis:{...row.analysis,related_id:"invalid"}}),/invalid|Report/);
 assert.match(hint({...row,analysis:{reason:"mismatch",category:"traffic"}},true),/Traffic.*selected category/);
});

test("the picker highlights only an exact match and leaves selection to a moderator",()=>{
 const nodes={"target-search":{value:""},"more-targets":{},targets:{
  replaceChildren(){this.children=[];},append(child){this.children.push(child);}
 }};
 const hit={id:fixture.analysis.related_id,category:"drainage",description:"Low ditch"};
 const other={...hit,id:"22222222-2222-4222-8222-222222222223",description:"High ditch"};
 const current={row:fixture,candidates:[other],after:other.id,target:null};
 const draw=runInNewContext(hints+source.slice(source.indexOf("function showTargets("),source.indexOf("function loadTargets("))+"\nshowTargets",{
  ...helpers,current,$:id=>nodes[id],say:(id,text)=>nodes[id]=text,roadName:()=>"Example Road",
  button:(label,cls,click)=>({label,click}),wouldLoseEdits:()=>false,mergePanel(){},fillFields(){},
 });
 draw();
 assert.match(nodes["target-status"],/Load more reports to find Report 22222222/);
 assert.doesNotMatch(nodes.targets.children[0].label,/Possible match/);
 current.candidates.push(hit);current.after=null;draw();
 assert.match(nodes.targets.children[0].label,/^Possible match.*Low ditch/);
 assert.equal(current.candidates[0],other);
 assert.equal(current.target,null);
 nodes["target-search"].value="high";draw();
 assert.equal(nodes.targets.children.length,1);
 assert.match(nodes.targets.children[0].label,/High ditch/);
 assert.equal(current.target,null);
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
