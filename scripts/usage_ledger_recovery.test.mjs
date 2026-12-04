import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  buildRecoveryAnalysis,
  buildUsageHistorySupplement,
  eventFingerprint,
  normalizeTokenUsageEvent,
  scanUsageHistory,
  writeRecoveryReports,
  writeUsageHistorySupplement,
} from "./lib/usage_ledger_recovery.mjs";

function tokenEvent(overrides = {}) {
  return {
    message: {
      type: "session-output",
      sessionId: "session-1",
      timestamp: "2026-05-28T10:36:50.672Z",
      payload: {
        eventType: "thread/tokenUsage/updated",
        jsonPayload: {
          threadId: "thread-1",
          turnId: "turn-1",
          tokenUsage: {
            total: {
              totalTokens: 100,
              inputTokens: 80,
              cachedInputTokens: 20,
              outputTokens: 20,
              reasoningOutputTokens: 5,
            },
            last: {
              totalTokens: 40,
              inputTokens: 30,
              cachedInputTokens: 10,
              outputTokens: 10,
              reasoningOutputTokens: 3,
            },
          },
        },
        ...overrides.payload,
      },
      ...overrides.message,
    },
  };
}

test("规范化 Token 事件只保留恢复账本需要的字段", () => {
  const normalized = normalizeTokenUsageEvent(tokenEvent());

  assert.deepEqual(normalized, {
    sessionId: "session-1",
    threadId: "thread-1",
    turnId: "turn-1",
    timestamp: "2026-05-28T10:36:50.672Z",
    hour: "2026-05-28T10:00:00.000Z",
    day: "2026-05-28",
    rawTokens: 40,
    effectiveTokens: 30,
    inputTokens: 30,
    cachedInputTokens: 10,
    outputTokens: 10,
    reasoningOutputTokens: 3,
    mode: "absolute",
  });
});

test("缺少 totalTokens 时使用输入加输出作为原始 Token", () => {
  const event = tokenEvent();
  delete event.message.payload.jsonPayload.tokenUsage.last.totalTokens;

  assert.equal(normalizeTokenUsageEvent(event)?.rawTokens, 40);
});

test("忽略无关事件和损坏时间戳", () => {
  const unrelated = tokenEvent({
    payload: { eventType: "item/completed" },
  });
  const invalidTime = tokenEvent({
    message: { timestamp: "not-a-date" },
  });

  assert.equal(normalizeTokenUsageEvent(unrelated), undefined);
  assert.equal(normalizeTokenUsageEvent(invalidTime), undefined);
});

test("相同规范化事件产生稳定指纹，Token 变化会改变指纹", () => {
  const first = normalizeTokenUsageEvent(tokenEvent());
  const second = normalizeTokenUsageEvent(tokenEvent());
  const changedEvent = tokenEvent();
  changedEvent.message.payload.jsonPayload.tokenUsage.last.outputTokens = 11;
  const changed = normalizeTokenUsageEvent(changedEvent);

  assert.ok(first);
  assert.ok(second);
  assert.ok(changed);
  assert.equal(eventFingerprint(first), eventFingerprint(second));
  assert.notEqual(eventFingerprint(first), eventFingerprint(changed));
  assert.match(eventFingerprint(first), /^[a-f0-9]{64}$/);
});

test("独立账本跨来源去重并记录文件级异常", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-usage-recovery-"));
  const dataDir = path.join(root, "data");
  const databasePath = path.join(root, "usage-history.sqlite");
  const currentDir = path.join(dataDir, "events", "session-1");
  const backupDir = path.join(dataDir, "events-backup", "session-1");
  fs.mkdirSync(currentDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  const line = JSON.stringify(tokenEvent());
  fs.writeFileSync(
    path.join(currentDir, "000000000001.jsonl"),
    `${line}\n${JSON.stringify({ message: { type: "session-status" } })}\n`,
  );
  fs.writeFileSync(
    path.join(backupDir, "000000000001.jsonl"),
    `${line}\n{broken-json\n`,
  );

  try {
    const result = await scanUsageHistory({ dataDir, databasePath });
    assert.equal(result.filesScanned, 2);
    assert.equal(result.tokenEventsSeen, 2);
    assert.equal(result.insertedEvents, 1);
    assert.equal(result.duplicateEvents, 1);
    assert.equal(result.parseErrors, 1);

    const database = new DatabaseSync(databasePath, { readOnly: true });
    try {
      assert.equal(
        database.prepare("SELECT COUNT(*) AS count FROM token_events").get().count,
        1,
      );
      assert.equal(
        database.prepare("SELECT COUNT(*) AS count FROM scan_files").get().count,
        2,
      );
      assert.equal(
        database.prepare("SELECT COUNT(*) AS count FROM scan_anomalies").get().count,
        1,
      );
    } finally {
      database.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("恢复报告区分可归日用量和只有累计值的差额", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-usage-analysis-"));
  const dataDir = path.join(root, "data");
  const outputDir = path.join(root, "output");
  const databasePath = path.join(outputDir, "usage-history.sqlite");
  const productionLedgerPath = path.join(dataDir, "usage-ledger.json");
  const eventDir = path.join(dataDir, "events", "session-1");
  fs.mkdirSync(eventDir, { recursive: true });

  const first = tokenEvent();
  const second = tokenEvent({
    message: { timestamp: "2026-05-29T11:00:00.000Z" },
  });
  second.message.payload.jsonPayload.tokenUsage.last = {
    totalTokens: 50,
    inputTokens: 40,
    cachedInputTokens: 10,
    outputTokens: 10,
    reasoningOutputTokens: 2,
  };
  fs.writeFileSync(
    path.join(eventDir, "000000000001.jsonl"),
    `${JSON.stringify(first)}\n${JSON.stringify(second)}\n`,
  );
  fs.writeFileSync(
    productionLedgerPath,
    JSON.stringify({
      version: 3,
      sessions: {
        "session-1": {
          sessionId: "session-1",
          totalTokens: 120,
          rawTotalTokens: 150,
          lastTokens: 30,
          rawLastTokens: 40,
          updatedAt: "2026-05-29T11:00:00.000Z",
        },
      },
      hourlyBuckets: {
        "2026-05-28T10:00:00.000Z": 30,
        "2026-05-29T11:00:00.000Z": 40,
      },
      rawHourlyBuckets: {
        "2026-05-28T10:00:00.000Z": 40,
        "2026-05-29T11:00:00.000Z": 50,
      },
      detailedHourlyBuckets: {},
    }),
  );

  try {
    await scanUsageHistory({ dataDir, databasePath });
    const analysis = buildRecoveryAnalysis({
      databasePath,
      productionLedgerPath,
      timeZone: "Asia/Shanghai",
    });
    assert.equal(analysis.recovered.eventCount, 2);
    assert.equal(analysis.recovered.rawTokens, 90);
    assert.equal(analysis.recovered.effectiveTokens, 70);
    assert.equal(analysis.production.lifecycleRawTokens, 150);
    assert.equal(analysis.comparison.unattributedLifecycleRawTokens, 60);
    assert.deepEqual(analysis.comparison.sessionCoverage, {
      unionSessionCount: 1,
      productionSessionCount: 1,
      recoveredSessionCount: 1,
      overlappingSessionCount: 1,
      productionOnlySessionCount: 0,
      recoveredOnlySessionCount: 0,
      recoveredHigherSessionCount: 0,
      productionHigherSessionCount: 1,
      equalSessionCount: 0,
      productionOnlyRawTokens: 0,
      recoveredOnlyRawTokens: 0,
      recoveredHigherRawDelta: 0,
      productionHigherRawDelta: 60,
      conservativeUnionRawTokens: 150,
      conservativeUnionDeltaFromProduction: 0,
    });
    assert.deepEqual(
      analysis.daily.map((item) => [item.day, item.rawTokens]),
      [["2026-05-28", 40], ["2026-05-29", 50]],
    );
    assert.equal(
      analysis.comparison.productionDaily.every((item) => item.rawDifference === 0),
      true,
    );

    const reports = writeRecoveryReports({ outputDir, analysis });
    assert.equal(fs.existsSync(reports.jsonPath), true);
    assert.equal(fs.existsSync(reports.markdownPath), true);
    assert.match(fs.readFileSync(reports.markdownPath, "utf8"), /无法归日/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("从 SQLite 导出受限的历史用量补充快照", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-usage-supplement-export-"));
  const dataDir = path.join(root, "data");
  const outputPath = path.join(root, "runtime", "usage-history-supplement.json");
  const databasePath = path.join(root, "usage-history.sqlite");
  const eventDir = path.join(dataDir, "events", "session-1");
  fs.mkdirSync(eventDir, { recursive: true });

  const expired = tokenEvent({
    message: { timestamp: "2025-09-20T10:00:00.000Z" },
  });
  const current = tokenEvent({
    message: { timestamp: "2026-09-20T10:00:00.000Z" },
  });
  const secondSession = tokenEvent({
    message: {
      sessionId: "session-2",
      timestamp: "2026-09-21T08:00:00.000Z",
    },
  });
  secondSession.message.payload.jsonPayload.tokenUsage.last = {
    totalTokens: 60,
    inputTokens: 50,
    cachedInputTokens: 20,
    outputTokens: 10,
    reasoningOutputTokens: 2,
  };
  fs.writeFileSync(
    path.join(eventDir, "000000000001.jsonl"),
    `${JSON.stringify(expired)}\n${JSON.stringify(current)}\n${JSON.stringify(secondSession)}\n`,
  );

  try {
    await scanUsageHistory({ dataDir, databasePath });
    const snapshot = buildUsageHistorySupplement({
      databasePath,
      generatedAt: new Date("2026-09-21T12:00:00.000Z"),
      timeZone: "Asia/Shanghai",
    });

    assert.equal(snapshot.version, 1);
    assert.equal(snapshot.generatedAt, "2026-09-21T12:00:00.000Z");
    assert.match(snapshot.sourceDatabaseSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(snapshot.sessions, {
      "session-1": { rawTokens: 80 },
      "session-2": { rawTokens: 60 },
    });
    assert.deepEqual(snapshot.daily, {
      "2026-09-20": {
        rawTokens: 40,
        effectiveTokens: 30,
        sessionCount: 1,
      },
      "2026-09-21": {
        rawTokens: 60,
        effectiveTokens: 40,
        sessionCount: 1,
      },
    });

    const result = writeUsageHistorySupplement({ outputPath, snapshot });
    assert.equal(result.outputPath, outputPath);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(outputPath, "utf8")),
      snapshot,
    );
    assert.equal(
      fs.readdirSync(path.dirname(outputPath)).some((name) => name.endsWith(".tmp")),
      false,
    );

    assert.throws(
      () => buildUsageHistorySupplement({ databasePath, maxSessions: 1 }),
      /会话数超过上限/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
