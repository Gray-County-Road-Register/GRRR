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
