// A user-initiated email draft, not an email sender. Official county business addresses.
export const COUNTY_RECIPIENTS=Object.freeze({to:"swendel@grayco.org",cc:"arogers@grayco.org"});
const clean=(v,max)=>String(v??"").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"").trim().slice(0,max);
const single=(v,max)=>clean(v,max).replace(/[\r\n]+/g," ");
export function countyEmail({road,position,date,category,description,published=false,id,photo=false}){
 const name=single(road,400)||"Road not specified",where=single(position,180),when=single(date,30),type=single(category,80),notes=clean(description,1500);
 const subject="Road observation — "+single(name,140);
 const lines=["Dear Public Works Administrator and County Clerk,","",published?"I am sharing the following published road observation for your information.":"I would like to share the following road observation for your information.","","Road: "+name];
 if(where)lines.push("Location: "+where);if(when)lines.push("Observation date: "+when);if(type)lines.push("Observation type: "+type);if(notes)lines.push("Details: "+notes);
 if(published&&/^[0-9a-f-]{36}$/i.test(id??""))lines.push("GRRR published record ID: "+id);
 if(photo)lines.push(published?"An approved photograph is available through the registry.":"A photograph is available; I can attach it separately if appropriate.");
 lines.push("","Please review this information as appropriate. Thank you.","","Prepared using the independent Gray County Road Registry: https://gray-county-road-register.github.io/GRRR/");
 const body=lines.join("\r\n");
 return {subject,body,url:"mailto:"+COUNTY_RECIPIENTS.to+"?cc="+encodeURIComponent(COUNTY_RECIPIENTS.cc)+"&subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(body)};
}
