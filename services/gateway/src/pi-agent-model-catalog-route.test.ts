import assert from "node:assert/strict";
import test from "node:test";
import { handlePiModelCatalogRoute, parsePiModelCatalogQuery } from "./pi-agent-model-catalog-route.js";
import { PiModelCatalogService } from "./pi-agent-model-catalog.js";

const path = "/providers/pi-agent/model-metadata";
const request = (body: unknown) => ({ method: "POST", pathname: path, authorized: true, readBody: async () => body });
const query = { modelId: "sample", modelProvider: "openai", baseUrl: "https://private.invalid/v1" };

test("资料查询鉴权先于读正文和下载，只接管本路由", async () => {
  const service = { lookup: async () => { throw new Error("不应下载"); } };
  const input = { ...request(query), authorized: false, readBody: async () => { throw new Error("不应读正文"); } };
  assert.equal((await handlePiModelCatalogRoute(input, service))?.status, 401);
  assert.equal(await handlePiModelCatalogRoute({ ...input, pathname: "/providers" }, service), undefined);
  assert.equal((await handlePiModelCatalogRoute({ ...input, authorized: true, method: "GET" }, service))?.status, 405);
});

test("资料查询支持未保存Provider，只读取必要字段，错误脱敏", async () => {
  const service = new PiModelCatalogService({ fetcher: async () => Response.json({ openai: { models: { sample: { id: "sample" } } } }) });
  assert.equal((await handlePiModelCatalogRoute(request(query), service))?.status, 200);
  const invalid = [null, { ...query, apiKey: "secret" }, { ...query, modelId: "" }, { ...query, baseUrl: "file:///tmp/no" }, { ...query, modelProvider: "a".repeat(49) }];
  for (const body of invalid) assert.equal((await handlePiModelCatalogRoute(request(body), service))?.status, 400);
  const failed = await handlePiModelCatalogRoute(request(query), { lookup: async () => { throw new Error("Bearer secret https://private.invalid"); } });
  assert.equal(failed?.status, 502);
  assert.doesNotMatch(JSON.stringify(failed), /Bearer|secret|private\.invalid/);
  assert.deepEqual(parsePiModelCatalogQuery({ ...query, baseUrl: "https://name:pass@private.invalid/v1?key=secret" }), { ...query, baseUrl: "https://private.invalid" });
});
