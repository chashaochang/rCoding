import assert from "node:assert/strict";
import test from "node:test";
import { PiModelCatalogService, PI_MODEL_CATALOG_MAX_BYTES, PI_MODEL_CATALOG_URL } from "./pi-agent-model-catalog.js";

const catalog = { p: { name: "P", models: { sample: { id: "sample", limit: { context: 123456 }, cost: { input: 1, output: 2 } } } } };
const query = { modelId: "sample", modelProvider: "p", baseUrl: "https://private.invalid?secret=hidden" };
test("目录下载单飞且全模型共享缓存，不把私有查询发送到外部", async () => {
  let calls = 0;
  const service = new PiModelCatalogService({ fetcher: async (url, options) => {
    calls++;
    assert.equal(url, PI_MODEL_CATALOG_URL);
    assert.deepEqual(options?.headers, { Accept: "application/json" });
    assert.equal(options?.body, undefined);
    await new Promise(resolve => setImmediate(resolve));
    return Response.json(catalog);
  } });
  const results = await Promise.all(Array.from({ length: 20 }, () => service.lookup(query)));
  assert.equal(calls, 1);
  assert.equal(results[0]!.recommendation.preset.contextWindow, 123456);
  await service.lookup({ ...query, modelId: "missing" });
  assert.equal(calls, 1);
});

test("一小时刷新、失败退避、24小时旧目录边界", async () => {
  let now = 1000, calls = 0, fail = false;
  const service = new PiModelCatalogService({ now: () => now, fetcher: async () => {
    calls++; if (fail) throw new Error("private error"); return Response.json(catalog);
  } });
  await service.lookup(query);
  now += 3600000; fail = true;
  assert.equal((await service.lookup(query)).stale, true);
  assert.equal(calls, 2);
  await service.lookup(query); assert.equal(calls, 2);
  now += 60000; fail = false;
  assert.equal((await service.lookup(query)).stale, false);
  assert.equal(calls, 3);
  now += 24 * 3600000 + 1; fail = true;
  await assert.rejects(service.lookup(query), /model_catalog_unavailable/);
});

test("首次失败也退避且错误不携带网络原文，超时会 abort", async () => {
  let calls = 0, aborted = false;
  const service = new PiModelCatalogService({ timeoutMs: 15, fetcher: async (_, options) => {
    calls++;
    return new Promise<Response>((_, reject) => options!.signal!.addEventListener("abort", () => { aborted = true; reject(new Error("Bearer secret")); }));
  } });
  await assert.rejects(service.lookup(query), /^Error: model_catalog_unavailable$/);
  assert.equal(aborted, true);
  await assert.rejects(service.lookup(query), /model_catalog_unavailable/);
  assert.equal(calls, 1);
});

test("响应正文停滞时超时取消 reader 并释放下载单飞", async () => {
  let cancelled = false, now = 1000, calls = 0;
  const service = new PiModelCatalogService({ timeoutMs: 10, now: () => now, fetcher: async () => {
    calls++;
    if (calls > 1) return Response.json(catalog);
    return new Response(new ReadableStream({ cancel() { cancelled = true; } }));
  } });
  await assert.rejects(service.lookup(query), /model_catalog_unavailable/);
  assert.equal(cancelled, true);
  now += 60_001;
  assert.equal((await service.lookup(query)).recommendation.preset.contextWindow, 123456);
});

test("下载按实际解压后字节和声明长度双重限流，坏JSON/空目录失败", async () => {
  for (const response of [new Response("{}", { headers: { "content-length": String(PI_MODEL_CATALOG_MAX_BYTES + 1) } }),
    new Response(new Uint8Array(PI_MODEL_CATALOG_MAX_BYTES + 1)), new Response("bad-json"), Response.json({}), new Response("unavailable", { status: 503 })]) {
    const service = new PiModelCatalogService({ fetcher: async () => response });
    await assert.rejects(service.lookup(query), /model_catalog_unavailable/);
  }
});
