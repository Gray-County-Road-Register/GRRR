import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {Miniflare, Response, convertV4MiniflareOptions} from "miniflare";
import {unstable_getMiniflareWorkerOptions} from "wrangler";
import {mock, road} from "./fixtures.mjs";

test("workerd runs the configured Sunday trigger and publishes to local R2", async t => {
  const config = fileURLToPath(new URL("./wrangler.toml", import.meta.url));
  const {main, workerOptions} = unstable_getMiniflareWorkerOptions(config);
  const roadRows = Array.from({length: 1985}, (_, i) => road(i + 1, [-100.41, 37.8]));
  const source = mock({roadRows, pageSize: 100});
  const runtime = new Miniflare(convertV4MiniflareOptions({
    compatibilityDate: workerOptions.compatibilityDate,
    compatibilityFlags: workerOptions.compatibilityFlags,
    r2Buckets: workerOptions.r2Buckets,
    rootPath: workerOptions.rootPath,
    modules: true,
    scriptPath: main,
    outboundService: async request => {
      const url = new URL(request.url);
      const data = await source(url.origin + url.pathname, Object.fromEntries(url.searchParams));
      return Response.json(data);
    }
  }));
  t.after(() => runtime.dispose());
  const worker = await runtime.getWorker();
  const result = await worker.scheduled({cron: workerOptions.cronTriggers[0]});
  assert.equal(result.outcome, "ok");
  const bucket = await runtime.getR2Bucket("SAFETY_ARCHIVE");
  const manifest = await (await bucket.get("latest.json")).json();
  assert.deepEqual(manifest.counts, {
    roads: 1985, crashes: 38, crashesGeoreferenced: 34, intersections: 2
  });
});
