// Validate the existing Pushover pair without sending a message or logging
// provider responses, device names, tokens or submission details.
export async function checkModeratorPush(env,request=fetch) {
  const token = env.GRRR_PUSHOVER_APP_TOKEN;
  const user = env.GRRR_PUSHOVER_USER_KEY;
  if (!token && !user) return false;
  if (!token || !user) throw Error("Set both GRRR Pushover secrets in Actions.");
  let valid;
  try {
    const result = await request("https://api.pushover.net/1/users/validate.json", {
      method: "POST",
      body: new URLSearchParams({token,user}),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    valid = result.ok && (await result.json()).status === 1;
  } catch {
    throw Error("Pushover verification unavailable. Retry the deployment.");
  }
  if (!valid) throw Error("Check the Pushover application token, user key and active phone registration.");
  return true;
}
