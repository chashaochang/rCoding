#!/usr/bin/env node

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {
  buildRecoveryAnalysis,
  scanUsageHistory,
  writeRecoveryReports,
} from "./lib/usage_ledger_recovery.mjs";

const args = parseArgs(process.argv.slice(2));
const dataDir = path.resolve(args.dataDir ?? "services/gateway/data");
const outputDir = path.resolve(
  args.outputDir ?? ".local/usage-ledger-recovery-20260921",
);
const timeZone = args.timeZone ?? "Asia/Shanghai";
const databasePath = path.join(outputDir, "usage-history.sqlite");
const productionLedgerPath = path.join(dataDir, "usage-ledger.json");
const logPath = path.join(outputDir, "scan.log");

if (!fs.existsSync(dataDir)) {
  throw new Error(`数据目录不存在：${dataDir}`);
}
fs.mkdirSync(outputDir, { recursive: true });
if (fs.existsSync(databasePath) && !args.resume) {
  throw new Error(
    `独立账本已存在：${databasePath}。如需继续扫描请传 --resume，或更换输出目录。`,
  );
}

fs.writeFileSync(
  logPath,
  `scan_started_at=${new Date().toISOString()}\n`
    + `data_dir=${dataDir}\n`
    + `output_dir=${outputDir}\n`
    + `time_zone=${timeZone}\n`,
  "utf8",
);

const productionBefore = fileSnapshot(productionLedgerPath);
appendLog(logPath, `production_before=${JSON.stringify(productionBefore)}`);
let lastLoggedIndex = 0;
const startedAt = Date.now();

const scan = await scanUsageHistory({
  dataDir,
  databasePath,
  timeZone,
  onProgress(progress) {
    const shouldLog = progress.index === progress.total
      || progress.index - lastLoggedIndex >= 10
      || progress.parseErrors > 0
      || progress.oversizedLines > 0;
    if (!shouldLog) return;
    lastLoggedIndex = progress.index;
    const message = [
      `progress=${progress.index}/${progress.total}`,
      `file=${progress.sourceFile}`,
      `bytes=${progress.snapshotBytes}`,
      `lines=${progress.lines}`,
      `tokens=${progress.tokenEvents}`,
      `inserted=${progress.inserted}`,
      `duplicates=${progress.duplicates}`,
      `parse_errors=${progress.parseErrors}`,
    ].join(" ");
    appendLog(logPath, message);
    process.stdout.write(`${message}\n`);
  },
});

const analysis = buildRecoveryAnalysis({
  databasePath,
  productionLedgerPath,
  timeZone,
});
const productionAfter = fileSnapshot(productionLedgerPath);
analysis.productionFileSnapshot = {
  before: productionBefore,
  after: productionAfter,
  changedDuringScan: productionBefore.sha256 !== productionAfter.sha256,
};
analysis.scanRun = {
  elapsedMs: Date.now() - startedAt,
  ...scan,
};
const reports = writeRecoveryReports({ outputDir, analysis });

appendLog(logPath, `scan_completed_at=${new Date().toISOString()}`);
appendLog(logPath, `scan_result=${JSON.stringify(scan)}`);
appendLog(logPath, `production_after=${JSON.stringify(productionAfter)}`);
appendLog(logPath, `analysis_json=${reports.jsonPath}`);
appendLog(logPath, `analysis_markdown=${reports.markdownPath}`);

process.stdout.write(`${JSON.stringify({
  databasePath,
  logPath,
  ...reports,
  integrityCheck: analysis.integrityCheck,
  recovered: analysis.recovered,
  comparison: {
    unattributedLifecycleRawTokens:
      analysis.comparison.unattributedLifecycleRawTokens,
    recoveredLifecyclePercent:
      analysis.comparison.recoveredLifecyclePercent,
  },
}, null, 2)}\n`);

function parseArgs(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--resume") {
      result.resume = true;
      continue;
    }
    const next = values[index + 1];
    if (!next || next.startsWith("--")) {
      throw new Error(`参数缺少值：${value}`);
    }
    if (value === "--data-dir") result.dataDir = next;
    else if (value === "--output-dir") result.outputDir = next;
    else if (value === "--time-zone") result.timeZone = next;
    else throw new Error(`未知参数：${value}`);
    index += 1;
  }
  return result;
}

function fileSnapshot(filePath) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, filePath };
  }
  const stat = fs.statSync(filePath);
  const content = fs.readFileSync(filePath);
  return {
    exists: true,
    filePath,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    sha256: createHash("sha256").update(content).digest("hex"),
  };
}

function appendLog(filePath, message) {
  fs.appendFileSync(filePath, `${message}\n`, "utf8");
}
