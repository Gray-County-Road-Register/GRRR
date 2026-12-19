// Opt-in on trusted devices only. Access tokens and moderation data stay in memory.
// Rotate the refresh token without extending the original 30-day deadline.
const key="grrr.moderator.session.v1";
const lifetime=30*86400000;
const valid=value=>typeof value==="string"&&value.length>0;
const expired=()=>Error("Your session ended. Sign in again.");

export function createModeratorSession({refresh,onRevoked=()=>{},onStorageError=()=>{}},browser=globalThis){
 let current=null;
 function remove(){
  try{browser.localStorage.removeItem(key);return true;}catch{onStorageError();return false;}
 }
 function read(){
  let raw;
  try{raw=browser.localStorage.getItem(key);}catch{return null;}
  if(!raw)return null;
  try{
   const record=JSON.parse(raw);
   if(valid(record.id)&&valid(record.refresh)&&Number.isFinite(record.until)&&
     record.until>Date.now()&&record.until<=Date.now()+lifetime)return record;
  }catch{/* Corrupt data cannot resume a session. */}
  remove();
  return null;
 }
 function save(session){
  const {id,until,refresh}=session;
  try{browser.localStorage.setItem(key,JSON.stringify({id,until,refresh}));}
  catch{
   // A blocked or full storage area should still allow a tab-only sign-in.
   session.id=null;if(remove())onStorageError();
  }
 }
 function suspend(){current=null;}
 function clear(){
  const previous=current;
  suspend();
  if(previous?.id&&read()?.id===previous.id)remove();
 }
 function revoke(session){
  if(session===current){clear();onRevoked();}
 }
 // Check the identity again after any network wait. A logout or sign-in in
 // another tab must never silently change the actor for a queued decision.
 function verify(session){
  if(!session||current!==session)throw expired();
  if(!session.id)return session.refresh;
  const saved=read();
  if(saved?.id!==session.id){revoke(session);throw expired();}
  return saved.refresh;
 }
 browser.addEventListener?.("storage",event=>{
  if((event.key===key||event.key===null)&&current?.id&&read()?.id!==current.id)revoke(current);
 });

 function accept(session,data){
  if(!valid(data?.access_token)){revoke(session);throw expired();}
  session.token=data.access_token;
  session.refresh=data.refresh_token;
  session.expires=Number.isFinite(data.expires_at)?data.expires_at*1000:
   Date.now()+(Number.isFinite(data.expires_in)?data.expires_in:3600)*1000;
 }
 async function start(data,remember=false){
  const session=current={};
  accept(session,data);
  if(remember&&valid(session.refresh)){
   session.id=browser.crypto.randomUUID();
   session.until=Date.now()+lifetime;
   save(session);
  }else{
   if(read())remove();
   if(remember)onStorageError();
  }
  return session.token;
 }
 async function rotate(session){
  const credential=verify(session);
  if(!valid(credential)){revoke(session);throw expired();}
  let data;
  try{data=await refresh(credential);}
  catch(e){
   const latest=verify(session);
   if([400,401,403].includes(e.status)&&latest===credential){revoke(session);throw expired();}
   throw e;
  }
  const latest=verify(session);
  if(!valid(data?.refresh_token)){revoke(session);throw expired();}
  accept(session,data);
  // If another tab rotated first without Web Locks, leave its newer value.
  if(session.id&&credential===latest)save(session);
  return session.token;
 }
 async function access(){
  const session=current;
  verify(session);
  if(session.token&&Date.now()+60000<session.expires)return session.token;
  if(!session.pending){
   const locks=session.id&&browser.navigator?.locks;
   const task=locks?locks.request(key,()=>rotate(session)):rotate(session);
   session.pending=task.finally(()=>{session.pending=null;});
  }
  const token=await session.pending;
  verify(session);
  return token;
 }
 async function restore(){
  const saved=read();
  current=saved;
  return saved?access():null;
 }
 return {start,restore,access,clear,suspend,hasSaved:()=>Boolean(read())};
}
