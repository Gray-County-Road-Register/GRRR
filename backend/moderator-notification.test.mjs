import assert from "node:assert/strict";
import { mock, test } from "node:test";
import worker from "../gateway/worker.mjs";
import {checkModeratorPush} from "./check-moderator-push.mjs";
import {reviewId} from "../review-link.mjs";
const alertId="7c26c977-d7e0-476e-9083-ccbadfa25fa4";

test("only accepted submissions trigger a push containing no submission details", async () => {
  const notifications = [];
  let upstream = { code: 202, status: "received_pending_review" };
  let deliveryCode = 200;
  mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).includes("/functions/v1/grrr-intake")) {
      return Response.json({ status: upstream.status, privateNote: "private" }, {
        status: upstream.code, headers:upstream.id?{"x-grrr-review-id":upstream.id}:{}
      });
    }
    assert.equal(url, "https://api.pushover.net/1/messages.json");
    assert.equal(options.redirect,"manual");
    assert.equal(options.headers["Content-Type"],"application/x-www-form-urlencoded");
    notifications.push(Object.fromEntries(new URLSearchParams(options.body)));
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
        "X-GRRR-Review-Id": "ffffffff-ffff-ffff-ffff-ffffffffffff",
      },
      body: JSON.stringify({ description: "private report details" }),
    });
    const response = await worker.fetch(request, env, { waitUntil: task => background.push(task) });
    await Promise.all(background);
    assert.equal(response.status, upstream.code);
    assert.equal(response.headers.get("X-GRRR-Review-Id"),null);
    assert.deepEqual(await response.json(), { status: upstream.status });
  }

  await submit();
  assert.deepEqual(notifications, [{
    token: "app-token",
    user: "user-key",
    title: "GRRR moderation",
    message: "New road observation received. Check reports and photos.",
    url: "https://gray-county-road-register.github.io/GRRR/moderator.html",
    url_title: "Open moderator queue",
  }]);

  upstream = { code: 409, status: "possible_duplicate",id:alertId };
  await submit();
  assert.equal(notifications.length, 1);

  upstream = { code: 202, status: "received_text_only_photo_failed",id:alertId };
  deliveryCode = 400;
  await submit();
  assert.equal(notifications.length, 2);
  assert.equal(console.warn.mock.callCount(), 1);
  deliveryCode=200;
  upstream = { code:202,status:"received_pending_review",id:alertId };
  await submit();
  for(const entry of notifications.slice(1)){
    assert.equal(entry.url,"https://gray-county-road-register.github.io/GRRR/moderator.html#review="+alertId);
    assert.equal(entry.url_title,"Review observation");
    assert.equal(reviewId(new URL(entry.url).hash),alertId);
    assert.doesNotMatch(JSON.stringify(entry),/private|ffffffff/);
  }
  upstream.id=alertId+"&action=publish";
  await submit();
  assert.equal(notifications[3].url,notifications[0].url);

  delete env.GRRR_PUSHOVER_APP_TOKEN;
  delete env.GRRR_PUSHOVER_USER_KEY;
  await submit();
  assert.equal(notifications.length, 4);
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

import {notifyModerator} from "../gateway/moderator-notification.mjs";
import {sign} from "./gateway-protocol.mjs";

const dest={GRRR_PUSHOVER_APP_TOKEN:"abc+one",GRRR_PUSHOVER_USER_KEY:"user/two"};

test("temporary provider failures get a single delayed retry, permanent failures do not",async t=>{
  const logs=[];
  for(const level of ["warn","log"]) t.mock.method(console,level,x=>logs.push(x));
  let responses=[503,200,429,401,"timeout",500];
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    assert.equal(new URLSearchParams(options.body).get("token"),dest.GRRR_PUSHOVER_APP_TOKEN);
    assert.equal(reviewId(new URL(new URLSearchParams(options.body).get("url")).hash),alertId);
    const code=responses.shift();
    if(code==="timeout")throw Error("private details");
    return Response.json({status:code===200?1:0,errors:["private details"]},{status:code});
  });
  const delays=[], delay=async ms=>delays.push(ms);
  for(const code of ["accepted","quota","rejected","temporary"])assert.equal(await notifyModerator(dest,{delay,reviewId:alertId}),code);
  assert.deepEqual(delays,[5100,5100]);
  assert.deepEqual(logs.map(l=>l.attempts),[2,1,1,2]);
  assert.doesNotMatch(JSON.stringify(logs),/private|abc|user\/two/);
  assert.ok(!JSON.stringify(logs).includes(alertId));
  assert.equal(responses.length,0);
});

test("signed test is separate from intake, rejects stale or modified proofs and never retries",async t=>{
  const secret="42".repeat(32);
  let sent=0,limited=false;
  const env={...dest,GRRR_GATEWAY_SECRET:secret,GRRR_PUSH_TEST_LIMIT:{limit:async()=>({success:!limited})}};
  t.mock.method(console,"warn",()=>{});
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(options.redirect!=="manual")throw TypeError("Unsupported Workers redirect mode");
    if(url==="https://api.pushover.net/1/users/validate.json"){
      assert.deepEqual(Object.keys(Object.fromEntries(new URLSearchParams(options.body))),["token","user"]);
      return Response.json({status:1,devices:["never log"]});
    }
    sent++;
    assert.equal(url,"https://api.pushover.net/1/messages.json");
    const fields=new URLSearchParams(options.body);
    assert.equal(fields.get("title"),"GRRR alert test");
    assert.doesNotMatch(options.body,/malicious/);
    return Response.json({status:0,errors:["private details"]},{status:503});
  });
  const path="https://gateway.example/internal/push-check";
  async function probe(mode,signedAs=mode,age=0){
    const ts=String(Date.now()-age);
    const proof=await sign(secret,"GRRR-PUSH-V1\n"+signedAs+"\n"+ts);
    return worker.fetch(new Request(path,{method:"POST",headers:{"x-grrr-time":ts,"x-grrr-mode":mode,"x-grrr-proof":proof},body:"malicious"}),env,{});
  }
  assert.equal((await worker.fetch(new Request(path,{method:"POST"}),env,{})).status,404);
  assert.equal((await probe("test","ready")).status,404);
  assert.equal((await probe("test","test",60000)).status,404);
  assert.deepEqual(await (await probe("ready")).json(),{result:"ready"});
  assert.equal(sent,0);
  assert.deepEqual(await (await probe("test")).json(),{result:"temporary"});
  limited=true;
  assert.equal((await probe("test")).status,429);
  assert.equal(sent,1);
});

test("the configured Workers runtime can validate and submit without following redirects",async t=>{
  const {checkLiveDestination}=await import("../gateway/moderator-notification.mjs");
  const calls=[];
  t.mock.method(console,"warn",()=>{});
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    calls.push([url,options.redirect]);
    if(options.redirect==="error")throw TypeError("Unsupported mode");
    return new Response(null,{status:307,headers:{Location:"https://elsewhere.invalid"}});
  });
  assert.equal(await checkLiveDestination(dest),"rejected");
  assert.equal(await notifyModerator(dest,{test:true}),"rejected");
  assert.deepEqual(calls,[
    ["https://api.pushover.net/1/users/validate.json","manual"],
    ["https://api.pushover.net/1/messages.json","manual"]
  ]);
});
