import assert from "node:assert/strict";
import { mock, test } from "node:test";
import worker from "../gateway/worker.mjs";
import {checkModeratorPush} from "./check-moderator-push.mjs";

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

test("deployment validates a configured destination without sending a push or printing provider errors", async () => {
  const token = { GRRR_PUSHOVER_APP_TOKEN: "private-app" };
  const user = { GRRR_PUSHOVER_USER_KEY: "private-user" };
  const both = {...token, ...user};
  const calls = [];
  const request = async (url, init) => {
    calls.push([url, init.method, Object.fromEntries(init.body), init.redirect]);
    return Response.json({status:1});
  };
  assert.equal(await checkModeratorPush({},request),false);
  for (const env of [token,user]) await assert.rejects(checkModeratorPush(env,request),/both GRRR/);
  assert.equal(calls.length,0);
  assert.equal(await checkModeratorPush(both,request),true);
  assert.deepEqual(calls,[["https://api.pushover.net/1/users/validate.json","POST",{token:"private-app",user:"private-user"},"error"]]);
  for (const fail of [
    async()=>Response.json({status:0,errors:["private-user"]}),
    async()=>Response.json({status:1},{status:403}),
    async()=>{throw new Error("private-app");},
  ]) {
    await assert.rejects(checkModeratorPush(both,fail),err=>/Pushover/.test(err.message)&&!err.message.includes("private-"));
  }
});
