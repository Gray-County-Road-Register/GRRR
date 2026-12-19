const consoleUrl = "https://gray-county-road-register.github.io/GRRR/moderator.html";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The deployed 2026-12-05 workerd rejects redirect: "error" before making
// a request. Handle all redirects as failures without following them.
async function sendForm(endpoint,body){
  return fetch("https://api.pushover.net/1/"+endpoint+".json", {
    method:"POST", body,
    headers:{"Content-Type":"application/x-www-form-urlencoded","Accept":"application/json",
      "User-Agent":"GRRR-Moderation/2"},
    redirect:"manual",signal:AbortSignal.timeout(8000)
  });
}

export async function checkLiveDestination(env){
  try {
    const payload=new URLSearchParams({token:env.GRRR_PUSHOVER_APP_TOKEN,user:env.GRRR_PUSHOVER_USER_KEY});
    const r=await sendForm("users/validate",payload.toString());
    if(r.status>=500)return "temporary";
    return r.status===200&&(await r.json())?.status===1 ? "ready" : "rejected";
  }catch{return "unconfirmed";}
}

async function deliver(env, test, reviewId) {
  const token = env.GRRR_PUSHOVER_APP_TOKEN;
  const user = env.GRRR_PUSHOVER_USER_KEY;
  if (!token || !user) return "unconfigured";
  const direct=!test&&typeof reviewId==="string"&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(reviewId);
  // Be explicit about the wire encoding across Node and Workers runtimes.
  const body = new URLSearchParams({
    token, user,
    title: test ? "GRRR alert test" : "GRRR moderation",
    message: test ? "Test from the live GRRR gateway. No report was submitted." :
      direct ? "New road observation received." :
      "New road observation received. Check reports and photos.",
    url: direct ? consoleUrl+"#review="+reviewId : consoleUrl,
    url_title: direct ? "Review observation" : "Open moderator queue"
  }).toString();
  try {
    const response=await sendForm("messages",body);
    if (response.status===429) return "quota";
    if (response.status>=500) return "temporary";
    if (response.status!==200) return "rejected";
    const result=await response.json();
    return result?.status===1 ? "accepted" : "rejected";
  } catch {
    return "unconfirmed";
  }
}

export async function notifyModerator(env, {test=false, delay=sleep, reviewId}={}) {
  let result=await deliver(env,test,reviewId);
  // One retry for temporary failures only. Keep both requests and the
  // provider's five-second backoff within the Worker's background window.
  const retry=!test && (result==="temporary"||result==="unconfirmed");
  if (retry) {
    await delay(5100);
    result=await deliver(env,false,reviewId);
  }
  // Never log keys, payloads, response bodies or device information.
  const event={event:"grrr_push",kind:test?"test":"report",result,attempts:retry?2:1};
  if (result==="accepted") console.log(event);
  else console.warn(event);
  return result;
}
