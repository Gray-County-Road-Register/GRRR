import assert from "node:assert/strict";
import { mock, test } from "node:test";
import worker from "../gateway/worker.mjs";

test("only accepted submissions trigger a push containing no submission details", async () => {
  const notifications = [];
  let upstream = { code: 202, status: "received_pending_review" };
  let deliveryCode = 200;
  mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).includes("/functions/v1/grrr-intake")) {
      return Response.json({ status: upstream.status, privateNote: "private" }, { status: upstream.code });
    }
    assert.equal(url, "https://api.pushover.net/1/messages.json");
    notifications.push(Object.fromEntries(options.body));
    return Response.json({ status: deliveryCode === 200 ? 1 : 0 }, { status: deliveryCode });
  });
  mock.method(console, "warn", () => {});

  const env = {
    GRRR_RATE_LIMIT: { limit: async () => ({ success: true }) },
    GRRR_GLOBAL_LIMIT: { limit: async () => ({ success: true }) },
    GRRR_GATEWAY_SECRET: "ab".repeat(32),
    GRRR_ANON_JWT: "test-jwt",
    GRRR_PUBLISHABLE_KEY: "test-key",
    GRRR_PUSHOVER_APP_TOKEN: "app-token",
    GRRR_PUSHOVER_USER_KEY: "user-key",
  };
  async function submit() {
    const background = [];
    const request = new Request("https://gateway.example/submit", {
      method: "POST",
      headers: {
        Origin: "https://gray-county-road-register.github.io",
        "Content-Type": "application/json",
        "CF-Connecting-IP": "192.0.2.1",
      },
      body: JSON.stringify({ description: "private report details" }),
    });
    const response = await worker.fetch(request, env, { waitUntil: task => background.push(task) });
    await Promise.all(background);
    assert.equal(response.status, upstream.code);
    assert.deepEqual(await response.json(), { status: upstream.status });
  }

  await submit();
  assert.deepEqual(notifications, [{
    token: "app-token",
    user: "user-key",
    title: "GRRR moderation",
    message: "A road observation is ready for review.",
    url: "https://gray-county-road-register.github.io/GRRR/moderator.html",
    url_title: "Open moderator queue",
  }]);

  upstream = { code: 409, status: "possible_duplicate" };
  await submit();
  assert.equal(notifications.length, 1);

  upstream = { code: 202, status: "received_text_only_photo_failed" };
  deliveryCode = 503;
  await submit();
  assert.equal(notifications.length, 2);
  assert.equal(console.warn.mock.callCount(), 1);

  delete env.GRRR_PUSHOVER_APP_TOKEN;
  delete env.GRRR_PUSHOVER_USER_KEY;
  await submit();
  assert.equal(notifications.length, 2);
});
