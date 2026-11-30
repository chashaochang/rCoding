import assert from "node:assert/strict";
import test from "node:test";
import {
  providerDefaultModelDescriptor,
  providerDefaultModelLabel,
  providerDefaultModelSubtitle,
} from "./console-assets/console-provider-model-default.js";

test("Console 使用服务端目录声明展示自动模型", () => {
  const catalog = {
    defaultModel: "model-a",
    defaultModelSource: "catalog-first",
    models: [
      { id: "model-a", label: "Model A" },
      { id: "model-b", label: "Model B" },
    ],
  };

  assert.deepEqual(providerDefaultModelDescriptor(catalog), {
    model: "model-a",
    source: "catalog-first",
    label: "Model A",
  });
  assert.equal(providerDefaultModelLabel(catalog), "自动 · Model A");
  assert.equal(providerDefaultModelSubtitle(catalog), "Gateway 默认");
});

test("Console 区分 Provider 自身默认和缺少可用模型", () => {
  assert.equal(
    providerDefaultModelLabel({ defaultModelSource: "runtime-default" }),
    "由 Provider 决定",
  );
  assert.equal(
    providerDefaultModelSubtitle({ defaultModelSource: "runtime-default" }),
    "使用 Provider 当前默认配置",
  );
  assert.equal(
    providerDefaultModelLabel({ defaultModelSource: "catalog-first" }),
    "请先配置模型",
  );
  assert.equal(
    providerDefaultModelSubtitle({ defaultModelSource: "catalog-first" }),
    "当前 Provider 没有可用模型",
  );
});

test("默认模型来源缺失时不根据列表第一项猜测", () => {
  const catalog = {
    models: [{ id: "model-a", label: "Model A" }],
  };

  assert.deepEqual(providerDefaultModelDescriptor(catalog), {
    model: "",
    source: "",
    label: "",
  });
  assert.equal(providerDefaultModelLabel(catalog), "默认模型");
});

test("固定默认显示具体型号，未返回名单仍保持；未设置明确提示", () => {
  const catalog = { defaultModel: "chosen", defaultModelSource: "provider-default",
    models: [{ id: "first", label: "First" }, { id: "chosen", label: "Chosen" }] };
  assert.equal(providerDefaultModelLabel(catalog), "默认 · Chosen");
  assert.equal(providerDefaultModelLabel({ ...catalog, models: [{ id: "first" }] }), "默认 · chosen");
  assert.equal(providerDefaultModelLabel({ defaultModelSource: "unconfigured" }), "请先设置默认模型");
  assert.equal(providerDefaultModelSubtitle({ defaultModelSource: "unconfigured" }), "请先设置默认模型或选择本次模型");
});
