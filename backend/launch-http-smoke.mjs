import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const c={window:{}};vm.runInNewContext(fs.readFileSync('config.js','utf8'),c);const cfg=c.window.GRRR_CONFIG;assert.equal(cfg.url,'https://loocovbqmvypvsjzdflu.supabase.co');assert.equal(cfg.intakeEnabled,false);
const origin='https://gray-county-road-register.github.io',headers={Origin:origin,apikey:cfg.publishableKey,Authorization:'Bearer '+cfg.anonJwt,'Content-Type':'application/json'};
async function post(path,body,extra={}){return fetch(cfg.url+path,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});}
const intake=await post('/functions/v1/grrr-intake',{});assert.equal(intake.status,403);assert.equal((await intake.json()).status,'gateway_required');
const maintenance=await post('/functions/v1/grrr-retention',{});assert.equal(maintenance.status,401);
const bad=await post('/functions/v1/grrr-retention',{}, {'x-grrr-maintenance-token':'0'.repeat(64)});assert.equal(bad.status,403);
for(const [profile,path] of [['net','http_request_queue?select=id&limit=1'],['vault','secrets?select=id&limit=1'],['public','grrr_ingress_attempts?select=nonce&limit=1'],['public','grrr_maintenance_control?select=singleton&limit=1']]){
 const r=await fetch(cfg.url+'/rest/v1/'+path,{headers:{apikey:cfg.publishableKey,Authorization:'Bearer '+cfg.anonJwt,'Accept-Profile':profile},signal:AbortSignal.timeout(15000)});assert(!r.ok,profile+' '+path+' unexpectedly readable');
}
for(const id of ['8a6bbc00-6ce8-49f1-9333-0c7cb53f6162','c75e2627-e644-41c5-bc1e-ef56fa0dd0cd','e530e2a1-a102-4bb0-b3fc-7e471199500a']){
 const r=await post('/functions/v1/grrr-photos',{action:'public',submission_id:id});assert.equal(r.status,404);
 const direct=await fetch(cfg.url+'/storage/v1/object/authenticated/grrr-evidence/'+id+'/compressed.jpg',{headers:{apikey:cfg.publishableKey,Authorization:'Bearer '+cfg.anonJwt},signal:AbortSignal.timeout(15000)});assert(!direct.ok,'Private bucket direct object access unexpectedly allowed');
}
const records=await fetch(cfg.url+'/rest/v1/grrr_published?select=id&limit=1',{headers:{apikey:cfg.publishableKey,Authorization:'Bearer '+cfg.anonJwt},signal:AbortSignal.timeout(15000)});assert(records.ok);assert.deepEqual(await records.json(),[]);
console.log('PASS: direct unsigned intake denied, unauthorized scheduler denied, private ledgers and extension schemas denied, all 3 deleted pilot photographs unavailable, direct Storage reads denied');
