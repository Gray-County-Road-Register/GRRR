// Fixed diagnostic; never expose credential values, hashes or arbitrary environment names.
const origin="https://gray-county-road-register.github.io";
Deno.serve(req=>{
 const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Authorization, apikey","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"};
 if(req.headers.get("Origin")!==origin)return new Response(null,{status:403,headers});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="GET")return new Response(null,{status:405,headers});
 const configured=key=>Boolean(Deno.env.get(key)?.trim());
 return new Response(JSON.stringify({site_key:configured("TURNSTILE_SITE_KEY"),sitekey:configured("TURNSTILE_SITEKEY"),grrr_site_key:configured("GRRR_TURNSTILE_SITE_KEY"),public_key:configured("TURNSTILE_PUBLIC_KEY"),secret_key:configured("TURNSTILE_SECRET_KEY"),secret_alias:configured("TURNSTILE_SECRET"),intake_enabled:Deno.env.get("GRRR_INTAKE_ENABLED")==="true",photos_enabled:Deno.env.get("GRRR_PHOTOS_ENABLED")==="true"}),{headers});
});
