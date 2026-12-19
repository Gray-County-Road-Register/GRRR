const consoleUrl = "https://gray-county-road-register.github.io/GRRR/moderator.html";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function deliver(env, test) {
  const token = env.GRRR_PUSHOVER_APP_TOKEN;
  const user = env.GRRR_PUSHOVER_USER_KEY;
  if (!token || !user) return "unconfigured";
  // Be explicit about the wire encoding across Node and Workers runtimes.
  const body = new URLSearchParams({
    token, user,
    title: test ? "GRRR alert test" : "GRRR moderation",
    message: test ? "Test from the live GRRR gateway. No report was submitted." :
      "New road observation received. Check reports and photos.",
    url: consoleUrl, url_title: "Open moderator queue"
  }).toString();
  try {
    const response = await fetch("https://api.pushover.net/1/messages.json", {
      method:"POST", body,
      headers:{"Content-Type":"application/x-www-form-urlencoded", "Accept":"application/json",
        "User-Agent":"GRRR-Moderation/2"},
      redirect:"error", signal:AbortSignal.timeout(8000)
    });
    if (response.status===429) return "quota";
    if (response.status>=500) return "temporary";
    if (response.status!==200) return "rejected";
    const result=await response.json();
    return result?.status===1 ? "accepted" : "rejected";
  } catch {
    return "unconfirmed";
  }
}

export async function notifyModerator(env, {test=false, delay=sleep}={}) {
  let result=await deliver(env,test);
  // One retry for temporary failures only. Keep both requests and the
  // provider's five-second backoff within the Worker's background window.
  const retry=!test && (result==="temporary"||result==="unconfirmed");
  if (retry) {
    await delay(5100);
    result=await deliver(env,false);
  }
  // Never log keys, payloads, response bodies or device information.
  const event={event:"grrr_push",kind:test?"test":"report",result,attempts:retry?2:1};
  if (result==="accepted") console.log(event);
  else console.warn(event);
  return result;
}
