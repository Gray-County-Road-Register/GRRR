import {test} from "node:test";
import assert from "node:assert/strict";
import {updateDecision} from "../update-review.mjs";

const fields={segment_id:"ng911:X",observed_on:"2026-01-01",position:"West",category:"surface",
 condition:"poor",activity:"other",severity:"unknown",description:"Ruts"};
const target={...fields,id:"target",version:"v1",status:"published",has_pending_photo:false};
const request={...fields,id:"incoming",version:"v2",status:"pending",target,update_for:"target",
 update_kind:"photo",position:"Elsewhere",description:"Additional photo of the reported condition.",
 has_pending_photo:true,has_draft:false};
const image={id:"photo",submission_id:"incoming",kind:"compressed",parent_status:"pending"};

test("one photo decision carries both revisions, a reviewed image and unchanged published fields",()=>{
 const {body}=updateDecision(request,image);
 assert.deepEqual(body,{action:"approve_update",status:"pending",id:request.id,version:"v2",
  target_id:"target",target_version:"v1",photo_id:"photo",reviewed:true,fields});
 for(const update_kind of ["photo","duplicate"]){
  assert.deepEqual(updateDecision({...request,update_kind,description:"Private note"},image).body.fields,fields);
 }
});

test("only the correct eligible preview enables a linked decision",()=>{
 for(const patch of [{submission_id:target.id},{kind:"original"},{parent_status:"published"},{id:""}]){
  assert.ok(updateDecision(request,{...image,...patch}).error);
 }
 for(const patch of [{target:null},{update_for:"elsewhere"},{version:""},{status:"published"},
  {target:{...target,status:"pending"}},{target:{...target,has_pending_photo:true}},{has_pending_photo:false}]){
  assert.ok(updateDecision({...request,...patch},image).error);
 }
 assert.ok(updateDecision(request,null).error);
 assert.ok(updateDecision({...request,has_pending_photo:false},null).error);
});

test("a text edit or saved draft uses the exact displayed fields and never includes private data",()=>{
 for(const update_kind of ["update","resolved","duplicate","photo"]){
  const row={...request,update_kind,description:"Fixed",flags:["private"],has_pending_photo:false,
   has_draft:["photo","duplicate"].includes(update_kind)};
  const {body}=updateDecision(row,update_kind==="photo"?image:null);
  if(update_kind==="photo"){
   assert.deepEqual(updateDecision({...row,has_pending_photo:true},image).body.fields,{...fields,position:"Elsewhere",description:"Fixed"});
   assert.equal(body,undefined);
  }else{
   assert.equal(body.photo_id,null);
   assert.deepEqual(body.fields,{...fields,position:"Elsewhere",description:"Fixed"});
  }
 }
});
