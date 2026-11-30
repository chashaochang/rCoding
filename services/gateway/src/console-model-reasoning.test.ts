import assert from "node:assert/strict";
import test from "node:test";
import { formatCapabilitySummary, mergeModelsDevCapabilityEntries, reasoningPolicyPage, upsertReasoningModel, upsertReasoningModelsBatch } from "./console-assets/console-model-reasoning-data.js";
import { createModelReasoningController } from "./console-assets/console-model-reasoning.js";

const policy = () => ({ schemaVersion: 1, fallback: { efforts: ["low", "medium", "high"] },
  models: Array.from({ length: 120 }, (_, i) => ({ protocol: "codex", model: `m${i}`, efforts: ["high"] })) });
const snapshot = () => ({ revision: "a".repeat(64), policy: policy(), customModels: [],
  protocols: [{ id: "codex", efforts: ["low", "medium", "high", "max"], customEfforts: false },
    { id: "pi-agent", efforts: ["low", "medium", "high"], customEfforts: true }] });

class Node extends EventTarget {
  children: Node[] = []; dataset: Record<string, string> = {}; private selectedValue = ""; textContent = "";
  get value() { return this.selectedValue; }
  set value(value: string) {
    this.selectedValue = this.tagName === "select" && !this.children.some((item) => item.value === value) ? "" : value;
  }
  hidden = false; disabled = false; checked = false; className = ""; type = ""; title = "";
  attrs = new Map<string, string>(); offsetParent = {};
  classList = { add: (..._names: string[]) => {}, remove: (..._names: string[]) => {} };
  constructor(readonly tagName = "div", readonly onFocus: (node: Node) => void = () => {}) { super(); }
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  getAttribute(key: string) { return this.attrs.get(key); }
  focus() { this.onFocus(this); }
  querySelectorAll(selector: string): Node[] {
    const all = this.children.flatMap((child) => [child, ...child.querySelectorAll("*")]);
    if (selector === "*") return all;
    if (selector === "input[data-effort]") return all.filter((node) => node.tagName === "input" && node.dataset.effort);
    if (selector === "input[data-service-tier]") return all.filter((node) => node.tagName === "input" && node.dataset.serviceTier);
    return all.filter((node) => selector.split(",").some((tag) => node.tagName === tag.trim()));
  }
}
function fixture(respond?: (method: string, body?: object) => Promise<object> | object) {
  const documentRef = Object.assign(new EventTarget(), { body: new Node(), activeElement: null as Node | null,
    createElement: (tag: string) => new Node(tag, (node) => { documentRef.activeElement = node; }) });
  const names = ["trigger", "dialog", "closeButton", "search", "protocolFilter", "reload", "addButton", "jsonToggle",
    "tablePanel", "rows", "pagination", "prev", "next", "editor", "model", "protocol", "efforts", "customEffort",
    "customField", "addEffort", "defaultEffort", "serviceTiers", "cancelEdit", "saveEntry", "jsonPanel", "jsonText", "saveJson", "status"];
  const elements = Object.fromEntries(names.map((name) => [name, new Node("div", (node) => { documentRef.activeElement = node; })]));
  elements.defaultEffort = new Node("select");
  elements.editor!.hidden = true;
  const requests: { method: string; body?: any }[] = [];
  const refreshed = new Map<Node, { value: string; disabled: boolean }>();
  let confirmed = true;
  const controller = createModelReasoningController({ elements, documentRef,
    translate: (text: string) => text,
    refreshSelect: (select: Node) => refreshed.set(select, { value: select.value, disabled: select.disabled }),
    confirmDialogController: { confirmAction: async () => confirmed },
    requestJson: async (_url: string, input: { method?: string; body?: string } = {}) => {
      const request = { method: input.method ?? "GET", ...(input.body ? { body: JSON.parse(input.body) } : {}) };
      requests.push(request);
      return respond ? respond(request.method, request.body) : snapshot();
    }, refreshDashboard: async () => {} });
  return { controller, elements, requests, refreshed, confirm: (value: boolean) => { confirmed = value; } };
}

test("运行方式和默认档位的可见下拉同步原生值及加载后的禁用态", async () => {
  const current = snapshot();
  Object.assign(current.policy.models[0]!, { defaultEffort: "high" });
  const view = fixture(() => current);
  await view.controller.open();
  await view.controller.editRule(current.policy.models[0]);
  assert.deepEqual(view.refreshed.get(view.elements.protocol!), { value: "codex", disabled: false });
  assert.deepEqual(view.refreshed.get(view.elements.defaultEffort!), { value: "high", disabled: false });
});

test("4096 规则筛选与分页每次最多 50 行，型号编辑保留完整 ID 和空列表", () => {
  const input = policy();
  input.models = Array.from({ length: 4096 }, (_, i) => ({ protocol: "codex", model: `m${i}`, efforts: ["high"] }));
  assert.equal(reasoningPolicyPage(input, { page: 0 }).rows.length, 50);
  assert.equal(reasoningPolicyPage(input, { search: "m4095" }).total, 1);
  assert.equal(reasoningPolicyPage(input, { protocol: "pi-agent" }).total, 0);
  const edited = upsertReasoningModel(input, { protocol: "codex", model: "m0", efforts: [] }, { protocol: "codex", model: "m0" });
  assert.deepEqual(edited.models[0]?.efforts, []);
  assert.deepEqual(input.models[0]?.efforts, ["high"]);
  assert.throws(() => upsertReasoningModel(input, { protocol: "codex", model: "m0", efforts: ["high"] }), /duplicate/);
  assert.throws(() => upsertReasoningModel(input, { protocol: "codex", model: "bad\nid", efforts: [] }), /model_name/);
});

test("全局维护页惰性请求、打开单飞、分页与重新打开不会重复请求", async () => {
  const view = fixture();
  assert.equal(view.requests.length, 0);
  await Promise.all([view.controller.open(), view.controller.open()]);
  assert.equal(view.requests.length, 1);
  assert.equal(view.elements.rows!.children.length, 50);
  view.elements.next!.dispatchEvent(new Event("click"));
  assert.equal(view.elements.rows!.children.length, 50);
  await view.controller.close();
  await view.controller.open();
  assert.equal(view.requests.length, 1);
});

test("JSON 与表格同一快照，新增/删除保存 revision 而不写 Provider 配置", async () => {
  let current = snapshot();
  const view = fixture((method, body) => {
    if (method === "PUT") current = { ...current, revision: "b".repeat(64), policy: (body as any).policy };
    return structuredClone(current);
  });
  await view.controller.open();
  await view.controller.editRule();
  view.elements.model!.value = "custom";
  const levels = view.elements.efforts!.querySelectorAll("input[data-effort]");
  for (const level of levels) level.checked = level.dataset.effort === "high";
  view.elements.defaultEffort!.value = "high";
  assert.equal(await view.controller.saveEntry(), true);
  assert.equal(view.requests[1]?.body.revision, "a".repeat(64));
  assert.equal(view.requests[1]?.body.policy.models.at(-1)?.model, "custom");
  assert.equal(Object.hasOwn(view.requests[1]!.body, "reasoningPolicy"), false);
  await view.controller.setMode("json");
  assert.equal(JSON.parse(view.elements.jsonText!.value).models.at(-1)?.model, "custom");
  view.elements.jsonText!.value = JSON.stringify({ ...current.policy, models: [] });
  assert.equal(await view.controller.saveJson(), true);
  assert.equal(view.requests[2]?.body.revision, "b".repeat(64));
  assert.deepEqual(view.controller.snapshot().policy.models, []);
});

test("过期保存保留 JSON 草稿，单飞与未保存关闭确认有效", async () => {
  let rejectSave = true;
  let finish: (() => void) | undefined;
  const view = fixture(async (method) => {
    if (method === "PUT") {
      if (rejectSave) throw Object.assign(new Error("配置已被更新"), { status: 409 });
      await new Promise<void>((resolve) => { finish = resolve; });
    }
    return snapshot();
  });
  await view.controller.open();
  await view.controller.setMode("json");
  const draft = JSON.stringify({ ...policy(), models: [] });
  view.elements.jsonText!.value = draft;
  assert.equal(await view.controller.saveJson(), false);
  assert.equal(view.elements.jsonText!.value, draft);
  view.confirm(false);
  assert.equal(await view.controller.close(), false);
  rejectSave = false;
  const pending = view.controller.saveJson();
  while (!finish) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await view.controller.saveJson(), false);
  assert.equal(await view.controller.close(), false);
  finish(); await pending;
});

test("编辑已保存型号时明确默认档位不会因重建选项而丢失", async () => {
  const current = snapshot();
  Object.assign(current.policy.models[0]!, { defaultEffort: "high" });
  const view = fixture(() => current);
  await view.controller.open();
  await view.controller.editRule(current.policy.models[0]);
  assert.equal(view.elements.defaultEffort!.value, "high");
  await view.controller.saveEntry();
  assert.equal(view.requests[1]?.body.policy.models[0]?.defaultEffort, "high");
});

test("速度编辑明确标准/Fast两档，新增默认标准且没有自动Fast默认值", async () => {
  const current = snapshot();
  Object.assign(current.protocols[0]!, { serviceTiers: ["standard", "fast"] });
  const view = fixture(() => current);
  await view.controller.open(); await view.controller.editRule();
  const tiers = view.elements.serviceTiers!.querySelectorAll("input[data-service-tier]");
  assert.deepEqual(tiers.map((item) => item.dataset.serviceTier), ["standard", "fast"]);
  assert.equal(tiers[0]?.checked, true); assert.equal(tiers[0]?.disabled, true);
  assert.equal(tiers[1]?.checked, false); assert.equal(tiers[1]?.disabled, false);
  view.elements.model!.value = "two-tiers";
  tiers[1]!.checked = true;
  await view.controller.saveEntry();
  const entry = view.requests[1]?.body.policy.models.at(-1);
  assert.deepEqual(entry.serviceTiers, ["standard", "fast"]);
  assert.equal(Object.hasOwn(entry, "defaultServiceTier"), false);
  await view.controller.editRule(entry);
  assert.equal(view.elements.serviceTiers!.querySelectorAll("input[data-service-tier]")[1]?.checked, true);
  view.elements.protocol!.value = "pi-agent";
  view.elements.protocol!.dispatchEvent(new Event("change"));
  const changed = view.elements.serviceTiers!.querySelectorAll("input[data-service-tier]");
  assert.equal(changed[1]?.checked, false); assert.equal(changed[1]?.disabled, true);
});

test("速度表格校验只允许标准或标准/Fast，未接通道的协议不能写Fast", () => {
  const input = policy();
  const entry = { protocol: "codex", model: "new-speed", efforts: [] };
  assert.deepEqual(upsertReasoningModel(input, entry).models.at(-1)?.serviceTiers, ["standard"]);
  for (const serviceTiers of [[], ["fast"], ["fast", "standard"], ["standard", "fast", "fast"], ["standard", "priority"]]) {
    assert.throws(() => upsertReasoningModel(input, { ...entry, serviceTiers }), /service_tiers/);
  }
  for (const protocol of ["claude-code", "pi-agent", "deepseek-harness"]) {
    assert.throws(() => upsertReasoningModel(input, { ...entry, protocol, serviceTiers: ["standard", "fast"] }), /service_tiers/);
  }
  assert.deepEqual(upsertReasoningModel(input, { ...entry, serviceTiers: ["standard", "fast"] }).models.at(-1)?.serviceTiers, ["standard", "fast"]);
});

test("两层覆盖作用域、完整能力摘要与 models.dev 批量覆盖合并", () => {
  const base = {
    schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"], serviceTiers: ["standard"] },
    models: [
      { protocol: "codex", model: "gpt-5.4", efforts: ["low", "medium", "high"], defaultEffort: "medium", contextWindow: 400000 },
    ],
  };
  const merged = upsertReasoningModelsBatch(base, [
    {
      protocol: "codex",
      providerConfigId: "prov-relay",
      model: "gpt-5.4",
      efforts: ["low", "medium", "high", "xhigh"],
      defaultEffort: "high",
      serviceTiers: ["standard", "fast"],
      contextWindow: 256000,
      maxTokens: 64000,
      input: ["text", "image"],
      cost: { input: 2.5, output: 10 },
      source: "models.dev",
    },
    {
      protocol: "antigravity",
      providerConfigId: "ag-local",
      model: "gemini-3-pro",
      efforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      contextWindow: 1000000,
      maxTokens: 65536,
      input: ["text", "image"],
      source: "models.dev",
    },
  ]);
  assert.equal(merged.models.length, 3);
  assert.equal(reasoningPolicyPage(merged, { providerConfigId: "prov-relay" }).total, 1);
  assert.equal(reasoningPolicyPage(merged, { protocol: "antigravity" }).total, 1);
  const summary = formatCapabilitySummary(merged.models[1]!);
  assert.ok(summary.some((item) => item.includes("推理 4档")));
  assert.ok(summary.some((item) => item.includes("256K")));
  assert.ok(summary.includes("图片"));
  assert.ok(summary.includes("Fast"));
});

test("mergeModelsDevCapabilityEntries 同步 models.dev 规格时保留已有 max/ultra 与 fast 配置", () => {
  const base = {
    schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"], serviceTiers: ["standard"] },
    models: [
      {
        protocol: "codex",
        model: "gpt-5.6-sol",
        efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
        defaultEffort: "low",
        serviceTiers: ["standard", "fast"],
      },
    ],
  };
  const updated = mergeModelsDevCapabilityEntries(base, [
    {
      protocol: "codex",
      model: "gpt-5.6-sol",
      efforts: ["low", "medium", "high", "xhigh"],
      defaultEffort: "medium",
      serviceTiers: ["standard"],
      displayName: "GPT-5.6 Sol",
      contextWindow: 1050000,
      maxTokens: 128000,
      input: ["text", "image"],
      source: "models.dev",
    },
  ]);
  assert.deepEqual(updated.models[0]?.efforts, ["low", "medium", "high", "xhigh", "max", "ultra"]);
  assert.equal(updated.models[0]?.defaultEffort, "low");
  assert.deepEqual(updated.models[0]?.serviceTiers, ["standard", "fast"]);
  assert.equal(updated.models[0]?.contextWindow, 1050000);
  assert.equal(updated.models[0]?.maxTokens, 128000);
  assert.equal(updated.models[0]?.source, "models.dev");
});
