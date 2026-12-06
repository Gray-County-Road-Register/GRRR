const consoleUrl = "https://gray-county-road-register.github.io/GRRR/moderator.html";

export async function notifyModerator(env) {
  const token = env.GRRR_PUSHOVER_APP_TOKEN;
  const user = env.GRRR_PUSHOVER_USER_KEY;
  if (!token && !user) return;
  if (!token || !user) {
    console.warn("GRRR moderator push is missing a credential");
    return;
  }

  try {
    const response = await fetch("https://api.pushover.net/1/messages.json", {
      method: "POST",
      body: new URLSearchParams({
        token,
        user,
        title: "GRRR moderation",
        message: "A road observation is ready for review.",
        url: consoleUrl,
        url_title: "Open moderator queue",
      }),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || (await response.json()).status !== 1) {
      console.warn("GRRR moderator push rejected", response.status);
    }
  } catch {
    console.warn("GRRR moderator push could not be delivered");
  }
}
