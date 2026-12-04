import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GatewayPersistence } from "./persistence.js";
import {
  USAGE_HISTORY_SUPPLEMENT_MAX_DAYS,
  USAGE_HISTORY_SUPPLEMENT_MAX_FILE_BYTES,
  USAGE_HISTORY_SUPPLEMENT_MAX_SESSIONS,
  normalizeUsageHistorySupplement,
} from "./usage-history-supplement.js";

function validSnapshot() {
  return {
    version: 1,
    generatedAt: "2026-09-21T09:00:00.000Z",
    sourceDatabaseSha256: "a".repeat(64),
    sessions: {
      "session-1": { rawTokens: 150 },
    },
    daily: {
      "2026-09-20": {
        rawTokens: 90,
        effectiveTokens: 70,
        sessionCount: 1,
      },
    },
  };
}

test("normalizeUsageHistorySupplement 接受并复制合法快照", () => {
  const source = validSnapshot();
  const normalized = normalizeUsageHistorySupplement(source);

  assert.deepEqual(normalized, source);
  assert.notEqual(normalized, source);
  assert.notEqual(normalized?.sessions, source.sessions);
  assert.notEqual(normalized?.daily, source.daily);
});

test("normalizeUsageHistorySupplement 拒绝未知版本和非法字段", () => {
  assert.equal(normalizeUsageHistorySupplement({
    ...validSnapshot(),
    version: 2,
  }), undefined);
  assert.equal(normalizeUsageHistorySupplement({
    ...validSnapshot(),
    sourceDatabaseSha256: "not-a-sha256",
  }), undefined);
  assert.equal(normalizeUsageHistorySupplement({
    ...validSnapshot(),
    sessions: { "session-1": { rawTokens: -1 } },
  }), undefined);
  assert.equal(normalizeUsageHistorySupplement({
    ...validSnapshot(),
    sessions: { "session-1": { rawTokens: Number.MAX_SAFE_INTEGER + 1 } },
  }), undefined);
  assert.equal(normalizeUsageHistorySupplement({
    ...validSnapshot(),
    daily: {
      "2026-02-30": {
        rawTokens: 1,
        effectiveTokens: 1,
        sessionCount: 1,
      },
    },
  }), undefined);
});

test("normalizeUsageHistorySupplement 拒绝超过会话和日期上限的快照", () => {
  const sessions = Object.fromEntries(
    Array.from(
      { length: USAGE_HISTORY_SUPPLEMENT_MAX_SESSIONS + 1 },
      (_, index) => [`session-${index}`, { rawTokens: index }],
    ),
  );
  assert.equal(normalizeUsageHistorySupplement({
    ...validSnapshot(),
    sessions,
  }), undefined);

  const daily = Object.fromEntries(
    Array.from(
      { length: USAGE_HISTORY_SUPPLEMENT_MAX_DAYS + 1 },
      (_, index) => [
        `day-${index}`,
        { rawTokens: index, effectiveTokens: index, sessionCount: 1 },
      ],
    ),
  );
  assert.equal(normalizeUsageHistorySupplement({
    ...validSnapshot(),
    daily,
  }), undefined);
});

test("GatewayPersistence 安全加载补充快照并在异常时回退", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-usage-supplement-"));
  const filePath = path.join(directory, "usage-history-supplement.json");
  const originalWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "));

  try {
    const persistence = new GatewayPersistence(directory);
    assert.equal(persistence.loadUsageHistorySupplement(), undefined);

    fs.writeFileSync(filePath, JSON.stringify(validSnapshot()), "utf8");
    assert.deepEqual(persistence.loadUsageHistorySupplement(), validSnapshot());

    fs.writeFileSync(filePath, "{broken-json", "utf8");
    assert.equal(persistence.loadUsageHistorySupplement(), undefined);

    fs.writeFileSync(filePath, JSON.stringify({ ...validSnapshot(), version: 2 }), "utf8");
    assert.equal(persistence.loadUsageHistorySupplement(), undefined);

    fs.writeFileSync(filePath, "", "utf8");
    fs.truncateSync(filePath, USAGE_HISTORY_SUPPLEMENT_MAX_FILE_BYTES + 1);
    assert.equal(persistence.loadUsageHistorySupplement(), undefined);
    assert.equal(warnings.length, 3);
  } finally {
    console.warn = originalWarn;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
