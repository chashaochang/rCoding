import assert from "node:assert/strict";
import test from "node:test";
import {
  providerUsagePanelPresentation,
} from "./console-assets/console-provider-usage.js";
import {
  createProviderUsagePanelController,
} from "./console-assets/console-provider-usage-panel.js";

test("Provider 额度面板展示官方 Codex 多个限制窗口", () => {
  const view = providerUsagePanelPresentation({
    kind: "rate-limits",
    providerId: "codex-official",
    providerName: "Official Codex",
    source: "codex-account",
    accountType: "chatgpt",
    planType: "pro",
    windows: [
      {
        id: "codex",
        name: "Codex",
        period: "primary",
        usedPercent: 72,
        windowDurationMins: 10_080,
        resetsAt: 1_800_000_000,
      },
      {
        id: "codex",
        name: "Codex",
        period: "secondary",
        usedPercent: 12,
        windowDurationMins: 300,
      },
    ],
    resetCreditsAvailable: 2,
    fetchedAt: "2026-09-21T00:00:00.000Z",
  }, { now: Date.parse("2026-09-21T00:00:10.000Z") });

  assert.equal(view.state, "ready");
  assert.equal(view.summary, "Pro");
  assert.deepEqual(view.rows.map((row) => ({
    label: row.label,
    progressPercent: row.progressPercent,
  })), [
    { label: "7 天窗口", progressPercent: 72 },
    { label: "5 小时窗口", progressPercent: 12 },
  ]);
  assert.equal(view.meta, "重置额度 2 次");
});

test("Provider 额度面板展示兼容服务的额度、已用和剩余", () => {
  const view = providerUsagePanelPresentation({
    kind: "balance",
    providerId: "newapi-main",
    providerName: "NewAPI Main",
    source: "newapi",
    scope: "provider_key",
    unit: "USD",
    unlimited: false,
    limit: 20,
    used: 5,
    remaining: 15,
    fetchedAt: "2026-09-21T00:00:00.000Z",
  }, { now: Date.parse("2026-09-21T00:00:10.000Z") });

  assert.equal(view.state, "ready");
  assert.equal(view.rows[0]?.label, "额度");
  assert.equal(view.rows[0]?.value, "$20.00");
  assert.equal(view.rows[1]?.value, "$5.00");
  assert.equal(view.rows[2]?.value, "$15.00");
  assert.equal(view.progressPercent, 25);
});

test("Provider 额度面板明确显示关闭、不支持和陈旧状态", () => {
  const disabled = providerUsagePanelPresentation({
    kind: "unsupported",
    providerId: "disabled",
    providerName: "Disabled",
    reason: "disabled",
    fetchedAt: "2026-09-21T00:00:00.000Z",
  }, { now: Date.parse("2026-09-21T00:00:10.000Z") });
  assert.equal(disabled.state, "unsupported");
  assert.equal(disabled.message, "Provider 已停用");

  const unavailable = providerUsagePanelPresentation({
    kind: "unsupported",
    providerId: "claude",
    providerName: "Claude Code",
    reason: "not_available",
    fetchedAt: "2026-09-21T00:00:00.000Z",
  }, { now: Date.parse("2026-09-21T00:00:10.000Z") });
  assert.equal(unavailable.message, "当前 Provider 暂不支持主动查询额度");

  const stale = providerUsagePanelPresentation({
    kind: "balance",
    providerId: "newapi",
    providerName: "NewAPI",
    source: "newapi",
    scope: "provider_key",
    unit: "USD",
    used: 1,
    fetchedAt: "2026-09-21T00:00:00.000Z",
  }, { now: Date.parse("2026-09-21T00:02:00.000Z") });
  assert.equal(stale.stale, true);
  assert.equal(stale.status, "数据可能已过期");
});

test("Provider 切换后丢弃旧响应且只读取当前展开项", async () => {
  const pending = new Map<string, ReturnType<typeof deferred>>();
  const requests: string[] = [];
  const renders: Array<{ target: string; state: string; name: string }> = [];
  const state = {
    providerUsageById: new Map(),
    providerUsageRequestId: 0,
  };
  const controller = createProviderUsagePanelController({
    state,
    requestJson: async (path) => {
      requests.push(path);
      const result = deferred();
      pending.set(path, result);
      return result.promise;
    },
    now: () => Date.parse("2026-09-21T00:00:10.000Z"),
    render: (target, view) => {
      renders.push({ target, state: view.state, name: view.providerName || "" });
    },
  });
  const first = {
    id: "provider-a",
    displayName: "Provider A",
    enabled: true,
  };
  const second = {
    id: "provider-b",
    displayName: "Provider B",
    enabled: true,
  };

  const firstLoad = controller.show(first, "target-a");
  const secondLoad = controller.show(second, "target-b");
  pending.get("/providers/provider-a/usage")?.resolve(balance("provider-a", "Provider A"));
  await firstLoad;
  pending.get("/providers/provider-b/usage")?.resolve(balance("provider-b", "Provider B"));
  await secondLoad;

  assert.deepEqual(requests, [
    "/providers/provider-a/usage",
    "/providers/provider-b/usage",
  ]);
  assert.equal(
    renders.some((item) => item.target === "target-b" && item.name === "Provider A"),
    false,
  );
  assert.equal(renders.at(-1)?.name, "Provider B");

  await controller.show(second, "target-b");
  assert.equal(requests.length, 2);
});

test("Provider 额度刷新和配置失效只影响指定 Provider", async () => {
  const requests: string[] = [];
  const state = {
    providerUsageById: new Map(),
    providerUsageRequestId: 0,
  };
  const controller = createProviderUsagePanelController({
    state,
    requestJson: async (path) => {
      requests.push(path);
      return balance("provider-a", "Provider A");
    },
    render: () => {},
  });
  const provider = {
    id: "provider-a",
    displayName: "Provider A",
    enabled: true,
  };

  await controller.show(provider, "target");
  await controller.show(provider, "target", { refresh: true });
  controller.invalidate(provider.id);
  await controller.show(provider, "target");

  assert.deepEqual(requests, [
    "/providers/provider-a/usage",
    "/providers/provider-a/usage?refresh=true",
    "/providers/provider-a/usage",
  ]);
});

function balance(providerId: string, providerName: string) {
  return {
    kind: "balance",
    providerId,
    providerName,
    source: "newapi",
    scope: "provider_key",
    unit: "USD",
    used: 1,
    fetchedAt: "2026-09-21T00:00:00.000Z",
  };
}

function deferred() {
  let resolve!: (value: ReturnType<typeof balance>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<ReturnType<typeof balance>>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}
