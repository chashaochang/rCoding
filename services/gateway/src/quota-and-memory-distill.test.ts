import assert from "node:assert/strict";
import test from "node:test";
import { buildProviderQuotaSummary } from "./provider-quota-summary-route.js";
import type { ProviderUsageService } from "./provider-usage.js";
import { parseAntigravityQuotaOutput, type AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import type { StoredProviderConfig } from "./provider-config.js";
import { isLowSignalMemoryText } from "./gateway-memory-capture-policy.js";
import { GatewayMemoryDistiller, memoryTextSimilarity } from "./gateway-memory-distiller.js";
import type { MemoryEntry, MemoryStoreApi } from "./gateway-memory-types.js";
// @ts-expect-error Console 前端模块以纯 ESM JS 编写，单测直接加载验证星系关联计算。
import { computeMemoryGalaxyLinks, layoutMemoryGalaxy } from "./console-assets/console-memory-galaxy.js";

test("buildProviderQuotaSummary 聚合 Codex 官方额度、兼容余额与 Antigravity 公开状态", async () => {
  const providers: StoredProviderConfig[] = [
    { id: "codex-1", type: "codex", displayName: "Codex 官方", enabled: true } as StoredProviderConfig,
    { id: "agy-1", type: "antigravity", displayName: "Antigravity CLI", enabled: true } as StoredProviderConfig,
    { id: "off-1", type: "codex", displayName: "已停用", enabled: false } as StoredProviderConfig,
  ];
  const usageService = {
    async getSnapshot(id: string) {
      return {
        kind: "rate-limits" as const,
        providerId: id,
        providerName: "Codex 官方",
        source: "codex-account" as const,
        email: "dev@example.com",

        planType: "Plus",
        windows: [{ id: "primary", period: "primary" as const, usedPercent: 35, windowDurationMins: 300 }],
        fetchedAt: "2026-11-26T00:00:00.000Z",
      };
    },
  } as unknown as ProviderUsageService;
  const agyInstaller = {
    async getStatus() {
      return { installed: true, source: "system" as const, version: "1.5.18", displayCommand: "agy 1.5.18", installing: false };
    },
    async getQuota() {
      return {
        fetchedAt: "2026-11-26T00:00:00.000Z",
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remainingPercent: 99, usedPercent: 1, resetTime: "2026-11-26T12:55:32Z" },
            ],
          },
        ],
      };
    },
  } as unknown as AntigravityRuntimeInstaller;

  const summary = await buildProviderQuotaSummary({
    getProviders: () => providers,
    usageService,
    antigravityInstaller: agyInstaller,
    getAntigravityAccountInfo: () => ({ tierName: "Google AI Pro", accountLabel: "个人 Pro 号" }),

  }, true);

  assert.equal(summary.items.length, 2);
  assert.equal(summary.items[0]!.kind, "rate-limits");
  assert.equal(summary.items[0]!.snapshot?.kind === "rate-limits" ? summary.items[0]!.snapshot.email : undefined, "dev@example.com");
  assert.equal(summary.items[1]!.kind, "antigravity");
  assert.equal(summary.items[1]!.antigravity?.version, "1.5.18");
  assert.equal(summary.items[1]!.antigravity?.tierName, "Google AI Pro");
  assert.equal(summary.items[1]!.antigravity?.accountLabel, "个人 Pro 号");

  assert.equal(summary.items[1]!.antigravity?.groups?.length, 1);
  assert.equal(summary.items[1]!.antigravity?.groups?.[0]?.buckets[0]?.remainingPercent, 99);
});

test("parseAntigravityQuotaOutput 正确解析 agy -p /quota JSON 并过滤 1970 初始重置时间", () => {
  const raw = JSON.stringify({
    conversation_id: "",
    status: "SUCCESS",
    num_turns: 0,
    usage: { total_tokens: 0 },
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.98998, reset_time: "2026-12-03T07:55:32Z" },
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.72, reset_time: "2026-11-26T12:55:32Z" },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            ],
          },
        ],
      },
    },
  });

  const snapshot = parseAntigravityQuotaOutput(raw, "2026-11-26T08:00:00.000Z");
  assert.ok(snapshot);
  assert.equal(snapshot.groups.length, 2);
  assert.equal(snapshot.groups[0]!.buckets[0]!.remainingPercent, 99);
  assert.equal(snapshot.groups[0]!.buckets[0]!.resetTime, "2026-12-03T07:55:32Z");
  assert.equal(snapshot.groups[0]!.buckets[1]!.remainingPercent, 72);
  assert.equal(snapshot.groups[0]!.buckets[1]!.usedPercent, 28);
  assert.equal(snapshot.groups[1]!.buckets[0]!.remainingPercent, 100);
  assert.equal(snapshot.groups[1]!.buckets[0]!.resetTime, undefined);
});

test("isLowSignalMemoryText 拦截一次性口令与短确认，放行长期偏好与服务器事实", () => {
  for (const noise of ["好的", "继续", "推送吧", "帮我提交到gitea", "更新一下代码", "ok", "thanks"]) {
    assert.equal(isLowSignalMemoryText(noise), true, `应拦截噪声: ${noise}`);
  }
  for (const signal of [
    "以后所有提交信息都用中文",
    "测试服务器地址是 192.168.1.10，用户 deploy",

    "默认不要修改 Docker 发布脚本",
    "I prefer TypeScript strict mode for new modules",
  ]) {
    assert.equal(isLowSignalMemoryText(signal), false, `不应误杀有效记忆: ${signal}`);
  }
});

test("GatewayMemoryDistiller 清理零引用噪声、合并近重复碎片并保护手动/高引用/资源记忆", async () => {
  const entries: MemoryEntry[] = [
    {
      id: "m-noise", version: 1, kind: "experience", scope: "personal", projectId: null,
      subject: "确认", text: "推送吧", aliases: [], useCount: 0,
      source: { role: "user", eventId: "e1", excerpt: "推送吧", observedAt: "2026-11-25T00:00:00.000Z" },
      createdAt: "2026-11-25T00:00:00.000Z", updatedAt: "2026-11-25T00:00:00.000Z", verifiedAt: null, expiresAt: null,
    },
    {
      id: "m-dup-high", version: 2, kind: "preference", scope: "personal", projectId: null,
      subject: "中文提交", text: "以后所有本地 git commit 提交信息统一使用中文编写", aliases: [], useCount: 5,
      source: { role: "user", eventId: "e2", excerpt: "以后所有本地 git commit 提交信息统一使用中文编写", observedAt: "2026-11-25T00:00:00.000Z" },
      createdAt: "2026-11-25T00:00:00.000Z", updatedAt: "2026-11-25T00:00:00.000Z", verifiedAt: null, expiresAt: null,
    },
    {
      id: "m-dup-low", version: 1, kind: "preference", scope: "personal", projectId: null,
      subject: "中文提交信息", text: "以后所有本地 git commit 提交信息统一使用中文", aliases: [], useCount: 0,
      source: { role: "user", eventId: "e3", excerpt: "以后所有本地 git commit 提交信息统一使用中文", observedAt: "2026-11-25T00:00:00.000Z" },
      createdAt: "2026-11-25T00:00:00.000Z", updatedAt: "2026-11-25T00:00:00.000Z", verifiedAt: null, expiresAt: null,
    },
    {
      id: "m-manual", version: 1, kind: "preference", scope: "personal", projectId: null,
      subject: "短手动", text: "简洁", aliases: [], useCount: 0,
      source: { role: "manual", eventId: "e4", excerpt: "简洁", observedAt: "2026-11-25T00:00:00.000Z" },
      createdAt: "2026-11-25T00:00:00.000Z", updatedAt: "2026-11-25T00:00:00.000Z", verifiedAt: null, expiresAt: null,
    },
  ];
  assert.ok(memoryTextSimilarity(entries[1]!.text, entries[2]!.text) >= 0.78);

  const deleted: string[] = [];
  const store = {
    async listEntries() { return { items: entries, total: entries.length }; },
    async forgetEntry(id: string) { deleted.push(id); },
  } as unknown as MemoryStoreApi;

  const distiller = new GatewayMemoryDistiller(store);
  const report = await distiller.distill();
  assert.equal(report.scanned, 4);
  assert.equal(report.pruned, 1);
  assert.equal(report.merged, 1);
  assert.equal(report.kept, 2);
  assert.deepEqual(deleted, ["m-noise", "m-dup-low"]);
});

test("computeMemoryGalaxyLinks 基于项目与关键词生成有界星座连线", () => {
  const laidOut = layoutMemoryGalaxy([
    { id: "1", kind: "decision", importance: "core", projectId: "p1", subject: "Gateway 发布流程与 npm 规范" },
    { id: "2", kind: "decision", importance: "important", projectId: "p1", subject: "Gateway npm 打包扫描规则" },
    { id: "3", kind: "preference", importance: "normal", projectId: null, subject: "中文回复偏好" },
  ]);
  const links = computeMemoryGalaxyLinks(laidOut);
  assert.equal(links.length, 1);
  assert.equal(links[0].from.id, "1");
  assert.equal(links[0].to.id, "2");
});
