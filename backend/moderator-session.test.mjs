import assert from "node:assert/strict";
import {test} from "node:test";
import {createModeratorSession} from "../moderator-session.mjs";

const key="grrr.moderator.session.v1";
const auth=(n,seconds=3600)=>({access_token:"access-"+n,refresh_token:"rotate-"+n,expires_in:seconds});
function fixture(){
 const entries=new Map(),listeners=[];
 let chain=Promise.resolve();
 const browser={
  crypto,localStorage:{getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)},
  addEventListener(type,listener){assert.equal(type,"storage");listeners.push(listener);},
  navigator:{locks:{request(name,fn){
   assert.equal(name,key);
   const job=chain.then(fn);chain=job.catch(()=>{});return job;
  }}}
 };
 const tab=(refresh,callbacks={})=>createModeratorSession({refresh,...callbacks},browser);
 return {entries,browser,tab,saved:()=>JSON.parse(entries.get(key)||"null"),
  sync:()=>listeners.forEach(fn=>fn({key}))};
}

test("default sign-in keeps credentials in memory, refreshes once and ends on page hide",async()=>{
 const f=fixture(),calls=[];
 const s=f.tab(async token=>{calls.push(token);return auth(2);});
 assert.equal(await s.start(auth(1,30)),"access-1");
 assert.deepEqual(await Promise.all([s.access(),s.access()]),["access-2","access-2"]);
 assert.deepEqual(calls,["rotate-1"]);
 assert.equal(f.entries.size,0);
 s.suspend();assert.equal(await s.restore(),null);
 await assert.rejects(s.access());
 assert.equal(await s.start({access_token:"mock"}),"mock");
 assert.equal(await s.access(),"mock");
});

test("opt-in persists only a rotating token, random ID and fixed deadline",async t=>{
 t.mock.timers.enable({apis:["Date"],now:1750000000000});
 const f=fixture(),s=f.tab(async token=>{assert.equal(token,"rotate-1");return auth(2);});
 await s.start({...auth(1),password:"secret",user:{email:"private@example.invalid"}},true);
 const first=f.saved();
 assert.deepEqual(Object.keys(first).sort(),["id","refresh","until"]);
 assert.equal(first.until,Date.now()+30*86400000);
 s.suspend();
 assert.equal(s.hasSaved(),true);
 t.mock.timers.tick(20*86400000);
 assert.equal(await s.restore(),"access-2");
 assert.deepEqual(f.saved(),{...first,refresh:"rotate-2"});
 t.mock.timers.tick(10*86400000);
 await assert.rejects(s.access(),/Sign in again/);
 assert.equal(f.saved(),null);
 assert.equal(await s.restore(),null);
});

test("blocked storage and missing refresh credentials fall back to tab-only sign-in",async()=>{
 for(const denied of [true,false]){
  const f=fixture();
  if(denied)Object.defineProperty(f.browser,"localStorage",{get(){throw Error("blocked");}});
  let warnings=0;
  const s=f.tab(null,{onStorageError:()=>warnings++});
  assert.equal(s.hasSaved(),false);
  await s.start(denied?auth(1):{access_token:"access-1"},true);
  assert.equal(await s.access(),"access-1");
  assert.equal(warnings,1);
  assert.equal(f.saved(),null);
 }
});

test("transient errors preserve a saved session, rejected refresh ends it",async()=>{
 const f=fixture();let revoked=0,count=0;
 const s=f.tab(async()=>{
  if(!count++)throw Error("offline");
  throw Object.assign(Error("rejected"),{status:400});
 },{onRevoked:()=>revoked++});
 await s.start(auth(1),true);s.suspend();
 await assert.rejects(s.restore(),/offline/);
 assert.equal(s.hasSaved(),true);assert.equal(revoked,0);
 await assert.rejects(s.restore(),/Sign in again/);
 assert.equal(s.hasSaved(),false);assert.equal(revoked,1);
});

test("two tabs serialize rotation and signout clears both",async()=>{
 const f=fixture(),calls=[];
 let revoked=0;
 const rotation=async token=>{calls.push(token);return auth(calls.length+1);};
 const a=f.tab(rotation),b=f.tab(rotation,{onRevoked:()=>revoked++});
 await a.start(auth(1,20),true);
 await Promise.all([a.access(),b.restore()]);
 assert.deepEqual(calls,["rotate-1","rotate-2"]);
 assert.equal(f.saved().refresh,"rotate-3");
 a.clear();f.sync();
 assert.equal(revoked,1);
 await assert.rejects(b.access());assert.equal(f.saved(),null);
});

test("a late rotation cannot restore a signed-out tab or overwrite a different account",async()=>{
 for(const action of ["logout","replace","suspend"]){
  const f=fixture(),begin=Promise.withResolvers(),finish=Promise.withResolvers();
  const s=f.tab(()=>{begin.resolve();return finish.promise;});
  await s.start(auth(1,1),true);
  const request=s.access();await begin.promise;
  if(action==="logout")s.clear();
  if(action==="replace")await f.tab().start(auth(99),true);
  if(action==="suspend")s.suspend();
  finish.resolve(auth(2));
  await assert.rejects(request,/Sign in again/);
  assert.equal(f.saved()?.refresh,action==="logout"?undefined:action==="replace"?"rotate-99":"rotate-1");
 }
});

test("unchecked sign-in replaces a remembered account and invalid data fails closed",async()=>{
 const f=fixture(),s=f.tab();
 f.entries.set(key,"{broken");assert.equal(await s.restore(),null);
 await s.start(auth(1),true);
 await s.start(auth(2),false);
 assert.equal(s.hasSaved(),false);
 assert.equal(await s.access(),"access-2");
});
