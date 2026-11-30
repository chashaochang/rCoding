import assert from "node:assert/strict";
import test from "node:test";
import { CodexAppServerRequestError } from "./codex-app-server-client.js";
import { CodexAccountService } from "./codex-account-service.js";

class FakeCodexAccountClient {
  calls = 0;
  notification?: (message: { method: string }) => void;
  unsupported = false;

  onNotification(listener: (message: { method: string }) => void): () => void {
    this.notification = listener;
    return () => {
      this.notification = undefined;
    };
  }

  async readAccount() {
    return {
      account: { type: "chatgpt", planType: "pro", email: "hidden@example.com" },
      requiresOpenaiAuth: true,
    };
  }

  async readAccountRateLimits() {
    this.calls += 1;
    if (this.unsupported) {
      throw new CodexAppServerRequestError("Method not found", -32601);
    }
    return {
      rateLimits: { limitId: "legacy", primary: { usedPercent: 1 } },
      rateLimitsByLimitId: {
        codex: {
          limitId: "codex",
          limitName: "Codex",
          planType: "pro",
          primary: {
            usedPercent: 72,
            windowDurationMins: 10_080,
            resetsAt: 1_800_000_000,
          },
          secondary: { usedPercent: 12, windowDurationMins: 300 },
        },
      },
      rateLimitResetCredits: { availableCount: 2 },
    };
  }

  async readAccountUsage() {
    if (this.unsupported) {
      throw new CodexAppServerRequestError("Method not found", -32601);
    }
    return {
      summary: {
        lifetimeTokens: 12_345,
        peakDailyTokens: 1_234,
        longestRunningTurnSec: 540,
        currentStreakDays: 8,
        longestStreakDays: 14,
      },
      dailyUsageBuckets: [
        { startDate: "2026-08-11", tokens: 321 },
        { startDate: "2026-08-12", tokens: 654 },
      ],
    };
  }
}

test("Codex 账号额度归一化多窗口并隐藏账号隐私字段", async () => {
  const client = new FakeCodexAccountClient();
  const service = new CodexAccountService(client, { now: () => 1_700_000_000_000 });

  const snapshot = await service.getSnapshot();

  assert.equal(snapshot.supported, true);
  assert.equal(snapshot.accountType, "chatgpt");
  assert.equal(snapshot.planType, "pro");
  assert.equal(snapshot.rateLimits[0]?.primary?.usedPercent, 72);
  assert.equal(snapshot.rateLimits[0]?.secondary?.windowDurationMins, 300);
  assert.equal(snapshot.resetCreditsAvailable, 2);
  assert.equal(snapshot.summary.lifetimeTokens, 12_345);
  assert.equal(snapshot.dailyUsage.length, 2);
  assert.equal("email" in snapshot, false);
  service.dispose();
});

test("Codex 账号额度使用十五秒单飞缓存并响应更新通知", async () => {
  let now = 1_000;
  const client = new FakeCodexAccountClient();
  const service = new CodexAccountService(client, { now: () => now });

  const [first, second] = await Promise.all([
    service.getSnapshot(),
    service.getSnapshot(),
  ]);
  assert.deepEqual(second, first);
  assert.equal(client.calls, 1);

  await service.getSnapshot();
  assert.equal(client.calls, 1);
  client.notification?.({ method: "account/rateLimits/updated" });
  now += 1;
  await service.getSnapshot();
  assert.equal(client.calls, 2);
  service.dispose();
});

test("Codex 账号额度方法不支持时返回稳定降级状态", async () => {
  const client = new FakeCodexAccountClient();
  client.unsupported = true;
  const service = new CodexAccountService(client);

  const snapshot = await service.getSnapshot();

  assert.equal(snapshot.supported, false);
  assert.equal(snapshot.accountType, "chatgpt");
  assert.deepEqual(snapshot.rateLimits, []);
  assert.deepEqual(snapshot.summary, {});
  service.dispose();
});
