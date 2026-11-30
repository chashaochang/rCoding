import assert from "node:assert/strict";
import test from "node:test";
import { indexPiModelCatalog, recommendPiModel } from "./pi-agent-model-catalog-match.js";

function source(models: Record<string, unknown>, name = "Official", api = "https://api.official.test/v1") { return { name, api, models }; }
const model = (extra = {}) => ({ id: "sample", name: "Sample", reasoning: true,
  modalities: { input: ["text", "image", "pdf"] }, limit: { context: 128000, output: 8192 }, ...extra });
const query = { modelId: "sample", modelProvider: "official" };

test("目录按精确 ID/Provider 填资料和基础价格，不引入接口兼容能力", () => {
  const index = indexPiModelCatalog({ official: source({ sample: model({ cost: { input: 0, output: 1.2 }, structured_output: true }) }) });
  const result = recommendPiModel(index, query);
  assert.equal(result.metadataMethod, "provider");
  assert.deepEqual(result.preset, { name: "Sample", reasoning: true, input: ["text", "image"], contextWindow: 128000, maxTokens: 8192, cost: { input: 0, output: 1.2 } });
  assert.equal(result.price.status, "reliable");
  assert.equal(result.price.method, "provider");
  assert.equal(recommendPiModel(index, { ...query, modelId: "sam" }).exactMatches, 0);
  assert.equal(recommendPiModel(index, { ...query, modelId: "models/SAMPLE" }).exactMatches, 1);
  assert.equal(recommendPiModel(index, { ...query, modelId: "official/sample" }).exactMatches, 1);
});

test("Provider 优先于域名，域名匹配不接受后缀伪装", () => {
  const index = indexPiModelCatalog({ official: source({ sample: model({ cost: { input: 3, output: 9 } }) }),
    other: source({ sample: model({ cost: { input: 4, output: 10 } }) }, "Other", "https://api.other.test") });
  assert.equal(recommendPiModel(index, { ...query, baseUrl: "https://api.other.test" }).preset.cost?.input, 3);
  const byHost = recommendPiModel(index, { ...query, modelProvider: "private", baseUrl: "https://api.other.test/v1" });
  assert.equal(byHost.metadataMethod, "base-url");
  assert.equal(byHost.price.providerName, "Other");
  assert.equal(recommendPiModel(index, { ...query, modelProvider: "private", baseUrl: "https://evilapi.other.test" }).price.status, "unreliable");
});

test("跨来源价格平票不填，单一未知渠道不当作共识，缺失缓存价格不补零", () => {
  const result = (providers: object) => recommendPiModel(indexPiModelCatalog(providers), { ...query, modelProvider: "private" });
  assert.equal(result({ one: source({ sample: model({ cost: { input: 1, output: 2 } }) }) }).price.reason, "insufficient-support");
  const tied = result({ one: source({ sample: model({ cost: { input: 1, output: 2 } }) }), two: source({ sample: model({ cost: { input: 3, output: 4 } }) }) });
  assert.equal(tied.price.reason, "conflict");
  assert.equal(tied.preset.cost, undefined);
  const agreed = result({ one: source({ sample: model({ cost: { input: 1, output: 2 } }) }), two: source({ sample: model({ cost: { input: 1, output: 2, cache_read: 0 } }) }) });
  assert.equal(agreed.price.method, "consensus");
  assert.deepEqual(agreed.preset.cost, { input: 1, output: 2 });
});

test("资料字段独立按六成共识填充，尊重 false 和零价格且拒绝坏数值", () => {
  const providers = Object.fromEntries([1, 2, 3].map(n => [`p${n}`, source({ sample: model({ reasoning: false,
    cost: { input: 0, output: 0, cache_write: -1 }, limit: { context: n === 3 ? 256000 : 128000, output: 8192 } }) })]));
  const result = recommendPiModel(indexPiModelCatalog(providers), { ...query, modelProvider: "proxy" });
  assert.equal(result.preset.contextWindow, 128000);
  assert.equal(result.preset.reasoning, false);
  assert.deepEqual(result.preset.cost, { input: 0, output: 0 });
  const invalid = recommendPiModel(indexPiModelCatalog({ p: source({ sample: model({ limit: { context: -1, output: Infinity }, cost: { input: -1, output: "2" } }) }) }), query);
  assert.equal(invalid.preset.contextWindow, undefined);
  assert.equal(invalid.preset.maxTokens, undefined);
  assert.equal(invalid.price.reason, "no-valid-price");
});

test("重复别名不能增加票数，返回值不能污染目录，目录总量有界", () => {
  const index = indexPiModelCatalog({ p: source({ first: model(), second: model() }) });
  const first = recommendPiModel(index, query);
  assert.equal(first.exactMatches, 1);
  first.preset.input!.push("image");
  assert.deepEqual(recommendPiModel(index, query).preset.input, ["text", "image"]);
  assert.throws(() => indexPiModelCatalog({}), /empty_model_catalog/);
  assert.throws(() => indexPiModelCatalog(Object.fromEntries(Array.from({ length: 513 }, (_, n) => [n, source({})]))), /invalid_model_catalog/);
});
