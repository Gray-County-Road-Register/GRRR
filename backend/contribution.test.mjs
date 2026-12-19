import assert from 'node:assert/strict';
import {choices,buildPayload,sendObservation} from '../contribution.mjs';
import {validate} from './validation.mjs';
const date='2026-12-05',base={segmentId:'ng911:test',date,position:'37.5, -100.4 (Manual pin)',description:'',attested:true,challenge:'synthetic-test'};
for(const choice of Object.keys(choices)){const p=buildPayload({...base,choice,description:choice==='other'?'Test observation':''});assert(!validate(p,date).error,choice);assert.equal(p.severity,'unknown');assert.equal(p.attested,true);}
assert.throws(()=>buildPayload({...base,choice:'other'}));
assert.throws(()=>buildPayload({...base,choice:'good',attested:false}));
assert.throws(()=>buildPayload({...base,choice:'good',challenge:''}));
assert.throws(()=>buildPayload({...base,choice:'good',segmentId:''}));
const p=buildPayload({...base,choice:'damage'}),cfg={url:'https://example.invalid',intakeEnabled:true,gatewayUrl:'https://example.invalid/submit',turnstileSiteKey:'test',anonJwt:'test',publishableKey:'test'};
let calls=0;
const send=async(url,opts)=>{calls++;assert.equal(url,cfg.gatewayUrl);assert.equal(JSON.parse(opts.body).segment_id,p.segment_id);assert.equal(opts.headers.Authorization,undefined);assert.equal(opts.headers.apikey,undefined);return {status:202,json:async()=>({status:'received_pending_review'})};};
await assert.rejects(sendObservation({...cfg,intakeEnabled:false},p,send));assert.equal(calls,0);
await assert.rejects(sendObservation({...cfg,turnstileSiteKey:''},p,send));assert.equal(calls,0);
await assert.rejects(sendObservation({...cfg,gatewayUrl:''},p,send));assert.equal(calls,0);
assert.equal(await sendObservation(cfg,p,send),'received_pending_review');
await assert.rejects(sendObservation(cfg,p,async()=>({status:409,json:async()=>({status:'possible_duplicate'})})),/already received/);
await assert.rejects(sendObservation(cfg,p,async()=>({status:503,json:async()=>({status:'intake_closed'})})),/closed/);
await assert.rejects(sendObservation(cfg,p,async()=>({status:200,json:async()=>({status:'received_pending_review'})})),/Receipt not confirmed/);
console.log('PASS: all seven categories, backend validation, consent, challenge, road, fail-closed config, receipt, duplicate and closed handling');

assert.equal(buildPayload({...base,choice:'traffic'}).activity,'other');
assert.equal(buildPayload({...base,choice:'damage'}).condition,'unknown');
console.log('PASS: generic observations do not infer haul activity or whole-road condition');

const target="08a12345-1234-4321-9876-123456789abc";
const targetDraft={...base,choice:"other",update_for:target,description:"Same issue west of the crossing"};
for(const update_kind of ["update","photo","duplicate","resolved"]){
 const out=buildPayload({...targetDraft,update_kind,hasPhoto:update_kind==="photo"});
 assert.equal(out.update_for,target);assert.equal(out.update_kind,update_kind);
 assert(!Object.hasOwn(out,"hasPhoto"));
 assert.equal(out.attested,true);assert.equal(out.challenge,base.challenge);
}
const photoDraft={...targetDraft,description:"",update_kind:"photo",hasPhoto:true};
assert.match(buildPayload(photoDraft).description,/photo/i);
for(const patch of [
 {update_for:"invalid"},{update_kind:"invalid"},{update_kind:undefined},{update_for:undefined},
 {hasPhoto:false},{update_kind:"duplicate"},{attested:false},{challenge:""},
 {update_kind:"update",hasPhoto:false}
])assert.throws(()=>buildPayload({...photoDraft,...patch}));
assert(!Object.hasOwn(p,"update_for"));assert(!Object.hasOwn(p,"update_kind"));
await assert.rejects(sendObservation(cfg,p,async()=>({status:409,json:async()=>({status:"possible_duplicate"})})),e=>e.code==="possible_duplicate");
await assert.rejects(sendObservation(cfg,p,async()=>({status:400,json:async()=>({status:"invalid_update"})})),/selected observation/);
console.log("PASS: updates require a precise parent, valid type, notes or photo, renewed consent and verification");

for(const [code,http,match] of [
 ["invalid_photo",400,/couldn’t read/],
 ["photo_too_large_after_normalization",400,/too large after compression/],
 ["photo_upload_closed",503,/uploads are paused/],
 ["body_too_large",413,/upload is too large/]
]){
 let count=0;
 await assert.rejects(sendObservation(cfg,{...p,photo:"fixture"},async()=>{
  count++;return {status:http,json:async()=>({status:code})};
 }),e=>e.rejected===true&&e.code===code&&match.test(e.message));
 assert.equal(count,1);
}
for(const reply of [
 async()=>{throw Error("lost");},
 async()=>({status:503,json:async()=>({status:"photo_too_large_after_normalization"})}),
 async()=>({status:202,json:async()=>null}),
 async()=>({status:500,json:async()=>{throw Error("invalid");}})
]){
 let count=0;
 await assert.rejects(sendObservation(cfg,p,async()=>{count++;return reply();}),
  e=>!e.rejected&&/before retrying/.test(e.message));
 assert.equal(count,1);
}
console.log("PASS: confirmed photo rejections are distinct from ambiguous receipts, with no resend");
