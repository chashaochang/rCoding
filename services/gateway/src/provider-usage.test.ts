import assert from "node:assert/strict";
import test from "node:test";
import type { GatewayCodexAccountUsage } from "./codex-account-service.js";
import type { StoredProviderConfig } from "./provider-config.js";
import {
  ProviderUsageService,
  type ProviderUsageSnapshot,
} from "./provider-usage.js";

const officialProvider: StoredProviderConfig = {
  id: "codex-official",
  type: "codex",
  displayName: "Official Codex",
  enabled: true,
  providerName: "official_codex",
  baseUrl: "https://api.openai.com/v1",
  models: ["gpt-5.4"],
  modelsSource: "remote",
  updatedAt: "2026-09-21T00:00:00.000Z",
  order: 0,
};

const compatibleProvider: StoredProviderConfig = {
  id: "newapi-main",
  type: "openai-compatible",
  displayName: "NewAPI Main",
  enabled: true,
  providerName: "newapi_main",
  baseUrl: "https://newapi.example/v1",
  apiKey: "secret-key",
  models: ["gpt-5.4"],
  modelsSource: "remote",
  updatedAt: "2026-09-21T00:00:00.000Z",
  order: 1,
};

class FakeProviderStore {
  providers = new Map<string, StoredProviderConfig>();

  constructor(...providers: StoredProviderConfig[]) {
    for (const provider of providers) {
      this.providers.set(provider.id, provider);
    }
  }

  getStoredSnapshot(id: string): StoredProviderConfig | undefined {
    return this.providers.get(id);
  }
}

class FakeCodexAccountUsage {
  calls = 0;

  async getSnapshot(): Promise<GatewayCodexAccountUsage> {
    this.calls += 1;
    return {
      supported: true,
      accountType: "chatgpt",
      planType: "pro",
      requiresOpenaiAuth: true,
      rateLimits: [{
        id: "codex",
        name: "Codex",
        planType: "pro",
        primary: {
          usedPercent: 72,
          windowDurationMins: 10_080,
          resetsAt: 1_800_000_000,
        },
        secondary: {
          usedPercent: 12,
          windowDurationMins: 300,
        },
      }],
      resetCreditsAvailable: 2,
      summary: {},
      dailyUsage: [],
      fetchedAt: "2026-09-21T00:00:00.000Z",
    };
  }
}

test("官方 Codex 返回独立限制窗口且十五秒内命中缓存", async () => {
  let now = 1_000;
  const store = new FakeProviderStore(officialProvider);
  const codex = new FakeCodexAccountUsage();
  const service = new ProviderUsageService(store, codex, {
    now: () => now,
  });

  const [first, second] = await Promise.all([
    service.getSnapshot(officialProvider.id),
    service.getSnapshot(officialProvider.id),
  ]);

  assert.deepEqual(second, first);
  assert.equal(first.kind, "rate-limits");
  if (first.kind !== "rate-limits") return;
  assert.equal(first.windows[0]?.usedPercent, 72);
  assert.equal(first.windows[0]?.period, "primary");
  assert.equal(first.windows[1]?.windowDurationMins, 300);
  assert.equal(first.resetCreditsAvailable, 2);
  assert.equal(codex.calls, 1);

  await service.getSnapshot(officialProvider.id);
  assert.equal(codex.calls, 1);
  now += 15_001;
  await service.getSnapshot(officialProvider.id);
  assert.equal(codex.calls, 2);
});

test("OpenAI Compatible 按当前 Provider 配置查询余额", async () => {
  const requested: string[] = [];
  const store = new FakeProviderStore(compatibleProvider);
  const service = new ProviderUsageService(store, new FakeCodexAccountUsage(), {
    fetch: async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("/api/status")) {
        return jsonResponse({
          success: true,
          data: { quota_display_type: "USD", quota_per_unit: 500_000 },
        });
      }
      return jsonResponse({
        code: true,
        data: {
          object: "token_usage",
          total_granted: 5_000_000,
          total_used: 1_250_000,
          total_available: 3_750_000,
          unlimited_quota: false,
        },
      });
    },
  });

  const snapshot = await service.getSnapshot(compatibleProvider.id);

  assert.equal(snapshot.kind, "balance");
  if (snapshot.kind !== "balance") return;
  assert.equal(snapshot.used, 2.5);
  assert.equal(snapshot.remaining, 7.5);
  assert.equal(snapshot.providerId, compatibleProvider.id);
  assert.equal(requested.length, 2);
  assert.ok(requested.every((url) => url.startsWith("https://newapi.example")));
  assert.doesNotMatch(JSON.stringify(snapshot), /secret-key/);
});

test("关闭和不支持的 Provider 不发起远程查询", async () => {
  let fetchCalls = 0;
  const disabled = { ...compatibleProvider, enabled: false };
  const claude: StoredProviderConfig = {
    id: "claude-main",
    type: "claude-code",
    displayName: "Claude Code",
    enabled: true,
    command: "claude",
    homePath: "/tmp/claude",
    defaultModel: "sonnet",
    permissionMode: "default",
    autoApprove: false,
    models: ["sonnet"],
    modelsSource: "manual",
    updatedAt: "2026-09-21T00:00:00.000Z",
    order: 2,
  };
  const store = new FakeProviderStore(disabled, claude);
  const codex = new FakeCodexAccountUsage();
  const service = new ProviderUsageService(store, codex, {
    fetch: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  });

  const disabledSnapshot = await service.getSnapshot(disabled.id);
  const unsupportedSnapshot = await service.getSnapshot(claude.id);

  assert.deepEqual(
    pickUnsupported(disabledSnapshot),
    { kind: "unsupported", reason: "disabled" },
  );
  assert.deepEqual(
    pickUnsupported(unsupportedSnapshot),
    { kind: "unsupported", reason: "not_available" },
  );
  assert.equal(fetchCalls, 0);
  assert.equal(codex.calls, 0);
});

test("多个兼容 Provider 的缓存和并发请求互相隔离", async () => {
  let now = 1_000;
  const secondProvider: StoredProviderConfig = {
    ...compatibleProvider,
    id: "newapi-backup",
    displayName: "NewAPI Backup",
    providerName: "newapi_backup",
    baseUrl: "https://backup.example/v1",
    updatedAt: "2026-09-21T00:00:01.000Z",
    order: 2,
  };
  const calls = new Map<string, number>();
  const store = new FakeProviderStore(compatibleProvider, secondProvider);
  const service = new ProviderUsageService(store, new FakeCodexAccountUsage(), {
    now: () => now,
    fetch: async (input) => {
      const url = new URL(String(input));
      calls.set(url.host, (calls.get(url.host) ?? 0) + 1);
      if (url.pathname === "/api/status") {
        return jsonResponse({
          success: true,
          data: { quota_display_type: "USD", quota_per_unit: 500_000 },
        });
      }
      const backup = url.host === "backup.example";
      return jsonResponse({
        code: true,
        data: {
          object: "token_usage",
          total_granted: 5_000_000,
          total_used: backup ? 2_000_000 : 1_000_000,
          total_available: backup ? 3_000_000 : 4_000_000,
          unlimited_quota: false,
        },
      });
    },
  });

  const [main, backup] = await Promise.all([
    service.getSnapshot(compatibleProvider.id),
    service.getSnapshot(secondProvider.id),
  ]);
  assert.equal(balanceUsed(main), 2);
  assert.equal(balanceUsed(backup), 4);
  assert.equal(calls.get("newapi.example"), 2);
  assert.equal(calls.get("backup.example"), 2);

  await service.getSnapshot(compatibleProvider.id);
  await service.getSnapshot(secondProvider.id);
  assert.equal(calls.get("newapi.example"), 2);
  assert.equal(calls.get("backup.example"), 2);

  now += 15_001;
  await service.getSnapshot(secondProvider.id);
  assert.equal(calls.get("newapi.example"), 2);
  assert.equal(calls.get("backup.example"), 4);
});

test("旧配置慢请求完成后不会覆盖新配置缓存", async () => {
  const store = new FakeProviderStore(compatibleProvider);
  let releaseOldRequest: (() => void) | undefined;
  const oldRequestGate = new Promise<void>((resolve) => {
    releaseOldRequest = resolve;
  });
  let newHostCalls = 0;
  const service = new ProviderUsageService(store, new FakeCodexAccountUsage(), {
    fetch: async (input) => {
      const url = new URL(String(input));
      if (url.host === "newapi.example") {
        await oldRequestGate;
      } else {
        newHostCalls += 1;
      }
      if (url.pathname === "/api/status") {
        return jsonResponse({
          success: true,
          data: { quota_display_type: "USD", quota_per_unit: 500_000 },
        });
      }
      const next = url.host === "next.example";
      return jsonResponse({
        code: true,
        data: {
          object: "token_usage",
          total_granted: 5_000_000,
          total_used: next ? 2_000_000 : 1_000_000,
          total_available: next ? 3_000_000 : 4_000_000,
          unlimited_quota: false,
        },
      });
    },
  });

  const oldRequest = service.getSnapshot(compatibleProvider.id);
  store.providers.set(compatibleProvider.id, {
    ...compatibleProvider,
    displayName: "NewAPI Next",
    baseUrl: "https://next.example/v1",
    updatedAt: "2026-09-21T00:00:01.000Z",
  });
  const next = await service.getSnapshot(compatibleProvider.id);
  releaseOldRequest?.();
  await oldRequest;
  const cached = await service.getSnapshot(compatibleProvider.id);

  assert.equal(balanceUsed(next), 4);
  assert.deepEqual(cached, next);
  assert.equal(newHostCalls, 2);
});

function pickUnsupported(snapshot: ProviderUsageSnapshot) {
  return snapshot.kind === "unsupported"
    ? { kind: snapshot.kind, reason: snapshot.reason }
    : { kind: snapshot.kind, reason: undefined };
}

function balanceUsed(snapshot: ProviderUsageSnapshot): number | undefined {
  return snapshot.kind === "balance" ? snapshot.used : undefined;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}
