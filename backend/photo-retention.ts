export {};
const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const safeKey=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(compressed|original)\.jpg$/i.test(v);
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return reply(405,{error:"method"});
 const token=req.headers.get("x-grrr-maintenance-token");
 if(!token||! /^[0-9a-f]{64}$/.test(token))return reply(401,{error:"unauthorized"});
 const base=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(base!=="https://loocovbqmvypvsjzdflu.supabase.co"||!service)return reply(503,{error:"unavailable"});
 const headers={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
 async function rpc(name:string,body:unknown){const r=await fetch(base+"/rest/v1/rpc/"+name,{method:"POST",headers,body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("rpc");return r.json();}
 try{
  const claims=await rpc("grrr_scheduled_purge_claim",{p_token:token});if(claims===null)return reply(403,{error:"unauthorized"});if(!Array.isArray(claims)||claims.length>5)return reply(503,{error:"invalid_claim"});
  let deleted=0,failed=0;
  for(const item of claims){
   if(!uuid(item.id)||!safeKey(item.object_key)){failed++;continue;}
   try{
    const r=await fetch(base+"/storage/v1/object/grrr-evidence",{method:"DELETE",headers,body:JSON.stringify({prefixes:[item.object_key]}),signal:AbortSignal.timeout(8000)});
    if(!r.ok&&r.status!==404){failed++;continue;}
    // Completion is conditional on the exact metadata object being absent. Never delete Storage rows through SQL.
    if(await rpc("grrr_photo_purge_complete",{p_id:item.id})===true)deleted++;else failed++;
   }catch{failed++;}
  }
  if(await rpc("grrr_scheduled_purge_record",{p_token:token,p_deleted:deleted,p_failed:failed})!==true)return reply(503,{error:"status_not_recorded"});
  return reply(failed?503:200,{deleted,failed});
 }catch{return reply(503,{error:"unavailable"});}
});
