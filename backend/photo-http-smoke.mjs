import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const context={window:{}};vm.runInNewContext(fs.readFileSync('config.js','utf8'),context);
const cfg=context.window.GRRR_CONFIG;
assert.equal(cfg.url,'https://loocovbqmvypvsjzdflu.supabase.co');
assert.equal(cfg.intakeEnabled,false);assert.equal(cfg.photoEnabled,false);
const headers={Origin:'https://gray-county-road-register.github.io',apikey:cfg.publishableKey,Authorization:'Bearer '+cfg.anonJwt,'Content-Type':'application/json'};
const unknown='00000000-0000-4000-8000-000000000001';
async function post(path,body,expected,code,extra={}){
 const r=await fetch(cfg.url+path,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 assert.equal(r.status,expected,path+' expected '+expected+' got '+r.status);
 const d=await r.json();if(code)assert.equal(d.status||d.error,code,path);
 console.log('PASS',path,expected,code||'');
}
await post('/functions/v1/grrr-intake',{},503,'intake_closed');
await post('/functions/v1/grrr-photos',{action:'public',submission_id:unknown},404,'not_found');
await post('/functions/v1/grrr-photos',{action:'queue'},401,'authentication_required');
await post('/functions/v1/grrr-photos',{action:'purge'},401,'authentication_required');
await post('/functions/v1/grrr-photos',{action:'public',submission_id:unknown},403,'origin',{Origin:'https://example.invalid'});
const r=await fetch(cfg.url+'/storage/v1/object/authenticated/grrr-evidence/'+unknown+'/compressed.jpg',{headers,signal:AbortSignal.timeout(15000)});
assert([400,401,403,404].includes(r.status),'Private object request unexpectedly succeeded: '+r.status);
console.log('PASS private storage denied or unavailable',r.status);
