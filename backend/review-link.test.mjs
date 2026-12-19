import {test} from "node:test";
import assert from "node:assert/strict";
import {reviewId,reviewDestination} from "../review-link.mjs";

const id="78fa059d-c018-48c5-b197-a785bfa9498d",other=id.slice(0,-1)+"e";
const pending={id,version:other,status:"pending",has_pending_photo:false};
const published={...pending,status:"published"};
const photo={id:other,submission_id:id,parent_status:"pending",kind:"compressed"};
test("only a single complete alert ID can select a report",()=>{
 assert.equal(reviewId(""),null);
 assert.equal(reviewId("#review="+id.toUpperCase()),id);
 for(const value of ["",id.slice(0,8),id+"?action=publish",id+"&review="+other,"https://example.com",id.replace("-","%2d")]){
  assert.equal(reviewId("#review="+value),"");
 }
});
test("route to the pending work, including when text was automatically published",()=>{
 const route=(record,photo=null)=>reviewDestination(id,{record,photo});
 assert.equal(route(null),"closed");
 assert.equal(route(pending),"editor");
 assert.equal(route({...pending,update_for:other}),"pending");
 assert.equal(route({...pending,has_pending_photo:true},photo),"pending");
 assert.equal(route(published),"published");
 assert.equal(route({...published,has_pending_photo:true},{...photo,parent_status:"published"}),"photos");
});
test("a bad response must not leave a different report ready for approval",()=>{
 const record={...pending,has_pending_photo:true};
 for(const data of [null,{record,photo:null},{record:null,photo},{record:{...pending,id:other},photo:null},
   {record:{...pending,status:"merged"},photo:null},{record:pending,photo},
   ...[{submission_id:other},{kind:"original"},{parent_status:"published"}].map(change=>({record,photo:{...photo,...change}}))]){
  assert.throws(()=>reviewDestination(id,data),/match/);
 }
});
