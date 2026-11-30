#!/usr/bin/env node

import path from "node:path";

import {
  buildUsageHistorySupplement,
  writeUsageHistorySupplement,
} from "./lib/usage_ledger_recovery.mjs";

const args = parseArgs(process.argv.slice(2));
const databasePath = path.resolve(
  args.database
    ?? ".local/usage-ledger-recovery-20260921/usage-history.sqlite",
);
const outputPath = path.resolve(
  args.output
    ?? "services/gateway/data/usage-history-supplement.json",
);
const timeZone = args.timeZone ?? "Asia/Shanghai";

const snapshot = buildUsageHistorySupplement({
  databasePath,
  timeZone,
});
writeUsageHistorySupplement({ outputPath, snapshot });

process.stdout.write(`${JSON.stringify({
  databasePath,
  outputPath,
  generatedAt: snapshot.generatedAt,
  sourceDatabaseSha256: snapshot.sourceDatabaseSha256,
  sessionCount: Object.keys(snapshot.sessions).length,
  activeDayCount: Object.keys(snapshot.daily).length,
}, null, 2)}\n`);

function parseArgs(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    const next = values[index + 1];
    if (!next || next.startsWith("--")) {
      throw new Error(`参数缺少值：${value}`);
    }
    if (value === "--database") result.database = next;
    else if (value === "--output") result.output = next;
    else if (value === "--time-zone") result.timeZone = next;
    else throw new Error(`未知参数：${value}`);
    index += 1;
  }
  return result;
}
