import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_TIME_ZONE = "Asia/Shanghai";
const DEFAULT_MAX_LINE_BYTES = 8 * 1024 * 1024;

/**
 * 把 Gateway Token 事件压缩为恢复账本需要的最小字段，避免把会话正文写入独立账本。
 */
export function normalizeTokenUsageEvent(
  value,
  { timeZone = DEFAULT_TIME_ZONE } = {},
) {
  const message = value?.message;
  if (
    message?.type !== "session-output"
    || typeof message.sessionId !== "string"
    || message.sessionId.length === 0
    || message.payload?.eventType !== "thread/tokenUsage/updated"
  ) {
    return undefined;
  }

  const timestampMs = Date.parse(message.timestamp);
  if (!Number.isFinite(timestampMs)) {
    return undefined;
  }

  const jsonPayload = readJsonPayload(message.payload);
  const tokenUsage = isRecord(jsonPayload?.tokenUsage)
    ? jsonPayload.tokenUsage
    : undefined;
  const last = isRecord(tokenUsage?.last) ? tokenUsage.last : undefined;
  if (!last) {
    return undefined;
  }

  const inputTokens = tokenCount(last.inputTokens);
  const cachedInputTokens = tokenCount(last.cachedInputTokens);
  const outputTokens = tokenCount(last.outputTokens);
  const reasoningOutputTokens = tokenCount(last.reasoningOutputTokens);
  const explicitTotal = tokenCount(last.totalTokens);
  const rawTokens = explicitTotal > 0
    ? explicitTotal
    : inputTokens + outputTokens;
  const effectiveTokens = inputTokens === 0 && outputTokens === 0
    ? rawTokens
    : Math.max(0, inputTokens - cachedInputTokens) + outputTokens;
  const timestamp = new Date(timestampMs).toISOString();
  const hourDate = new Date(timestampMs);
  hourDate.setUTCMinutes(0, 0, 0);

  return {
    sessionId: message.sessionId,
    threadId: textOrEmpty(jsonPayload?.threadId),
    turnId: textOrEmpty(jsonPayload?.turnId),
    timestamp,
    hour: hourDate.toISOString(),
    day: dayKey(timestampMs, timeZone),
    rawTokens,
    effectiveTokens,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    mode: tokenUsage?.mode === "delta" ? "delta" : "absolute",
  };
}

export function eventFingerprint(event) {
  const fields = [
    event.sessionId,
    event.timestamp,
    event.threadId,
    event.turnId,
    event.rawTokens,
    event.effectiveTokens,
    event.inputTokens,
    event.cachedInputTokens,
    event.outputTokens,
    event.reasoningOutputTokens,
    event.mode,
  ];
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

export async function scanUsageHistory({
  dataDir,
  databasePath,
  timeZone = DEFAULT_TIME_ZONE,
  maxLineBytes = DEFAULT_MAX_LINE_BYTES,
  onProgress,
}) {
  if (!dataDir || !databasePath) {
    throw new Error("dataDir 和 databasePath 不能为空");
  }

  const sources = listUsageEventFiles(dataDir);
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  initializeRecoveryDatabase(database);

  const insertEvent = database.prepare(`
    INSERT OR IGNORE INTO token_events (
      fingerprint,
      session_id,
      thread_id,
      turn_id,
      timestamp,
      hour,
      day,
      raw_tokens,
      effective_tokens,
      input_tokens,
      cached_input_tokens,
      output_tokens,
      reasoning_output_tokens,
      mode,
      first_source_file,
      first_source_line
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAnomaly = database.prepare(`
    INSERT INTO scan_anomalies (
      source_file,
      source_line,
      kind,
      detail
    ) VALUES (?, ?, ?, ?)
  `);
  const deleteFileAnomalies = database.prepare(
    "DELETE FROM scan_anomalies WHERE source_file = ?",
  );
  const upsertFile = database.prepare(`
    INSERT INTO scan_files (
      source_file,
      source_kind,
      snapshot_bytes,
      modified_at,
      line_count,
      token_event_count,
      inserted_event_count,
      duplicate_event_count,
      parse_error_count,
      oversized_line_count,
      completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_file) DO UPDATE SET
      source_kind = excluded.source_kind,
      snapshot_bytes = excluded.snapshot_bytes,
      modified_at = excluded.modified_at,
      line_count = excluded.line_count,
      token_event_count = excluded.token_event_count,
      inserted_event_count = excluded.inserted_event_count,
      duplicate_event_count = excluded.duplicate_event_count,
      parse_error_count = excluded.parse_error_count,
      oversized_line_count = excluded.oversized_line_count,
      completed_at = excluded.completed_at
  `);

  const totals = {
    filesScanned: 0,
    snapshotBytes: 0,
    linesScanned: 0,
    tokenEventsSeen: 0,
    insertedEvents: 0,
    duplicateEvents: 0,
    parseErrors: 0,
    oversizedLines: 0,
  };

  try {
    setMetadata(database, "scan_started_at", new Date().toISOString());
    setMetadata(database, "data_dir", path.resolve(dataDir));
    setMetadata(database, "time_zone", timeZone);
    setMetadata(database, "source_file_count", String(sources.length));

    for (let index = 0; index < sources.length; index += 1) {
      const source = sources[index];
      const stat = fs.statSync(source.filePath);
      const snapshotBytes = stat.size;
      const relativePath = path.relative(dataDir, source.filePath);
      const fileStats = {
        lines: 0,
        tokenEvents: 0,
        inserted: 0,
        duplicates: 0,
        parseErrors: 0,
        oversizedLines: 0,
      };

      database.exec("BEGIN IMMEDIATE");
      try {
        deleteFileAnomalies.run(relativePath);
        if (snapshotBytes > 0) {
          const stream = fs.createReadStream(source.filePath, {
            encoding: "utf8",
            start: 0,
            end: snapshotBytes - 1,
          });
          const lines = readline.createInterface({
            input: stream,
            crlfDelay: Infinity,
          });

          for await (const line of lines) {
            fileStats.lines += 1;
            const lineBytes = Buffer.byteLength(line);
            if (lineBytes > maxLineBytes) {
              fileStats.oversizedLines += 1;
              insertAnomaly.run(
                relativePath,
                fileStats.lines,
                "oversized-line",
                `lineBytes=${lineBytes}`,
              );
              continue;
            }

            let parsed;
            try {
              parsed = JSON.parse(line);
            } catch (error) {
              fileStats.parseErrors += 1;
              insertAnomaly.run(
                relativePath,
                fileStats.lines,
                "json-parse-error",
                truncateDetail(error instanceof Error ? error.message : String(error)),
              );
              continue;
            }

            const event = normalizeTokenUsageEvent(parsed, { timeZone });
            if (!event) {
              continue;
            }
            fileStats.tokenEvents += 1;
            const fingerprint = eventFingerprint(event);
            const result = insertEvent.run(
              fingerprint,
              event.sessionId,
              event.threadId,
              event.turnId,
              event.timestamp,
              event.hour,
              event.day,
              event.rawTokens,
              event.effectiveTokens,
              event.inputTokens,
              event.cachedInputTokens,
              event.outputTokens,
              event.reasoningOutputTokens,
              event.mode,
              relativePath,
              fileStats.lines,
            );
            if (result.changes > 0) {
              fileStats.inserted += 1;
            } else {
              fileStats.duplicates += 1;
            }
          }
        }

        upsertFile.run(
          relativePath,
          source.kind,
          snapshotBytes,
          stat.mtime.toISOString(),
          fileStats.lines,
          fileStats.tokenEvents,
          fileStats.inserted,
          fileStats.duplicates,
          fileStats.parseErrors,
          fileStats.oversizedLines,
          new Date().toISOString(),
        );
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw new Error(
          `扫描失败：${relativePath}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }

      totals.filesScanned += 1;
      totals.snapshotBytes += snapshotBytes;
      totals.linesScanned += fileStats.lines;
      totals.tokenEventsSeen += fileStats.tokenEvents;
      totals.insertedEvents += fileStats.inserted;
      totals.duplicateEvents += fileStats.duplicates;
      totals.parseErrors += fileStats.parseErrors;
      totals.oversizedLines += fileStats.oversizedLines;
      onProgress?.({
        index: index + 1,
        total: sources.length,
        sourceFile: relativePath,
        snapshotBytes,
        ...fileStats,
      });
    }

    setMetadata(database, "scan_completed_at", new Date().toISOString());
    setMetadata(database, "snapshot_bytes", String(totals.snapshotBytes));
    return totals;
  } finally {
    database.close();
  }
}

export function buildRecoveryAnalysis({
  databasePath,
  productionLedgerPath,
  timeZone = DEFAULT_TIME_ZONE,
}) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrityRow = database.prepare("PRAGMA integrity_check").get();
    const totals = database.prepare(`
      SELECT
        COUNT(*) AS event_count,
        COUNT(DISTINCT session_id) AS session_count,
        COUNT(DISTINCT day) AS active_day_count,
        MIN(timestamp) AS first_timestamp,
        MAX(timestamp) AS last_timestamp,
        COALESCE(SUM(raw_tokens), 0) AS raw_tokens,
        COALESCE(SUM(effective_tokens), 0) AS effective_tokens,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(cached_input_tokens), 0) AS cached_input_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(reasoning_output_tokens), 0) AS reasoning_output_tokens
      FROM token_events
    `).get();
    const scan = database.prepare(`
      SELECT
        COUNT(*) AS file_count,
        COALESCE(SUM(snapshot_bytes), 0) AS snapshot_bytes,
        COALESCE(SUM(line_count), 0) AS line_count,
        COALESCE(SUM(token_event_count), 0) AS token_event_count,
        COALESCE(SUM(inserted_event_count), 0) AS inserted_event_count,
        COALESCE(SUM(duplicate_event_count), 0) AS duplicate_event_count,
        COALESCE(SUM(parse_error_count), 0) AS parse_error_count,
        COALESCE(SUM(oversized_line_count), 0) AS oversized_line_count
      FROM scan_files
    `).get();
    const sources = database.prepare(`
      SELECT
        source_kind AS sourceKind,
        COUNT(*) AS fileCount,
        COALESCE(SUM(snapshot_bytes), 0) AS snapshotBytes,
        COALESCE(SUM(line_count), 0) AS lineCount,
        COALESCE(SUM(token_event_count), 0) AS tokenEventCount,
        COALESCE(SUM(inserted_event_count), 0) AS insertedEventCount,
        COALESCE(SUM(duplicate_event_count), 0) AS duplicateEventCount,
        COALESCE(SUM(parse_error_count), 0) AS parseErrorCount
      FROM scan_files
      GROUP BY source_kind
      ORDER BY source_kind
    `).all().map(normalizeSqliteRow);
    const anomalies = database.prepare(`
      SELECT kind, COUNT(*) AS count
      FROM scan_anomalies
      GROUP BY kind
      ORDER BY kind
    `).all().map(normalizeSqliteRow);
    const timeConflictCount = toNumber(database.prepare(`
      SELECT COUNT(*) AS count
      FROM (
        SELECT session_id, timestamp
        FROM token_events
        GROUP BY session_id, timestamp
        HAVING COUNT(*) > 1
      )
    `).get()?.count);
    const daily = database.prepare(`
      SELECT
        day,
        COUNT(*) AS eventCount,
        COUNT(DISTINCT session_id) AS sessionCount,
        COALESCE(SUM(raw_tokens), 0) AS rawTokens,
        COALESCE(SUM(effective_tokens), 0) AS effectiveTokens,
        COALESCE(SUM(input_tokens), 0) AS inputTokens,
        COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens,
        COALESCE(SUM(output_tokens), 0) AS outputTokens,
        COALESCE(SUM(reasoning_output_tokens), 0) AS reasoningOutputTokens
      FROM token_events
      GROUP BY day
      ORDER BY day
    `).all().map(normalizeSqliteRow);

    const production = loadProductionLedgerAnalysis(
      productionLedgerPath,
      timeZone,
    );
    const recoveredByDay = new Map(daily.map((item) => [item.day, item]));
    const productionDaily = production.daily.map((item) => {
      const recovered = recoveredByDay.get(item.day);
      const recoveredRawTokens = recovered?.rawTokens ?? 0;
      const recoveredEffectiveTokens = recovered?.effectiveTokens ?? 0;
      return {
        day: item.day,
        productionRawTokens: item.rawTokens,
        recoveredRawTokens,
        rawDifference: recoveredRawTokens - item.rawTokens,
        productionEffectiveTokens: item.effectiveTokens,
        recoveredEffectiveTokens,
        effectiveDifference: recoveredEffectiveTokens - item.effectiveTokens,
      };
    });
    const recoveredRawTokens = toNumber(totals.raw_tokens);
    const lifecycleRawTokens = production.lifecycleRawTokens;
    const sessionCoverage = buildSessionCoverage(
      database,
      productionLedgerPath,
    );

    return {
      generatedAt: new Date().toISOString(),
      databasePath: path.resolve(databasePath),
      integrityCheck: integrityRow?.integrity_check ?? "unknown",
      scan: {
        fileCount: toNumber(scan.file_count),
        snapshotBytes: toNumber(scan.snapshot_bytes),
        lineCount: toNumber(scan.line_count),
        tokenEventCount: toNumber(scan.token_event_count),
        insertedEventCount: toNumber(scan.inserted_event_count),
        duplicateEventCount: toNumber(scan.duplicate_event_count),
        parseErrorCount: toNumber(scan.parse_error_count),
        oversizedLineCount: toNumber(scan.oversized_line_count),
        sources,
        anomalies,
        timeConflictCount,
      },
      recovered: {
        eventCount: toNumber(totals.event_count),
        sessionCount: toNumber(totals.session_count),
        activeDayCount: toNumber(totals.active_day_count),
        firstTimestamp: totals.first_timestamp ?? null,
        lastTimestamp: totals.last_timestamp ?? null,
        rawTokens: recoveredRawTokens,
        effectiveTokens: toNumber(totals.effective_tokens),
        inputTokens: toNumber(totals.input_tokens),
        cachedInputTokens: toNumber(totals.cached_input_tokens),
        outputTokens: toNumber(totals.output_tokens),
        reasoningOutputTokens: toNumber(totals.reasoning_output_tokens),
      },
      production,
      comparison: {
        unattributedLifecycleRawTokens: Math.max(
          0,
          lifecycleRawTokens - recoveredRawTokens,
        ),
        recoveredOverLifecycleRawTokens: Math.max(
          0,
          recoveredRawTokens - lifecycleRawTokens,
        ),
        recoveredLifecyclePercent: lifecycleRawTokens > 0
          ? round((recoveredRawTokens / lifecycleRawTokens) * 100, 4)
          : 0,
        sessionCoverage,
        productionDaily,
      },
      daily,
    };
  } finally {
    database.close();
  }
}

export function writeRecoveryReports({ outputDir, analysis }) {
  fs.mkdirSync(outputDir, { recursive: true });
  const jsonPath = path.join(outputDir, "analysis.json");
  const markdownPath = path.join(outputDir, "analysis.md");
  writeTextAtomic(jsonPath, `${JSON.stringify(analysis, null, 2)}\n`);
  writeTextAtomic(markdownPath, buildAnalysisMarkdown(analysis));
  return { jsonPath, markdownPath };
}

export function buildUsageHistorySupplement({
  databasePath,
  generatedAt = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
  maxSessions = 20_000,
  maxDays = 366,
}) {
  if (!databasePath || !fs.existsSync(databasePath)) {
    throw new Error(`恢复数据库不存在：${databasePath ?? ""}`);
  }
  if (!Number.isSafeInteger(maxSessions) || maxSessions <= 0) {
    throw new Error("maxSessions 必须是正整数");
  }
  if (!Number.isSafeInteger(maxDays) || maxDays <= 0 || maxDays > 366) {
    throw new Error("maxDays 必须是 1 到 366 的整数");
  }

  const generatedDate = generatedAt instanceof Date
    ? new Date(generatedAt.getTime())
    : new Date(generatedAt);
  if (!Number.isFinite(generatedDate.getTime())) {
    throw new Error("generatedAt 不是合法时间");
  }

  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrity = database.prepare("PRAGMA integrity_check").get()?.integrity_check;
    if (integrity !== "ok") {
      throw new Error(`SQLite 完整性检查失败：${integrity ?? "unknown"}`);
    }

    const sessionCount = toNumber(database.prepare(`
      SELECT COUNT(DISTINCT session_id) AS count
      FROM token_events
    `).get()?.count);
    if (sessionCount > maxSessions) {
      throw new Error(`恢复会话数超过上限：${sessionCount} > ${maxSessions}`);
    }

    const sessionRows = database.prepare(`
      SELECT
        session_id AS sessionId,
        COALESCE(SUM(raw_tokens), 0) AS rawTokens
      FROM token_events
      GROUP BY session_id
      ORDER BY session_id
    `).all();
    const endDay = dayKey(generatedDate.getTime(), timeZone);
    const startDay = shiftDayKey(endDay, -(maxDays - 1));
    const dailyRows = database.prepare(`
      SELECT
        day,
        COALESCE(SUM(raw_tokens), 0) AS rawTokens,
        COALESCE(SUM(effective_tokens), 0) AS effectiveTokens,
        COUNT(DISTINCT session_id) AS sessionCount
      FROM token_events
      WHERE day >= ? AND day <= ?
      GROUP BY day
      ORDER BY day
    `).all(startDay, endDay);

    return {
      version: 1,
      generatedAt: generatedDate.toISOString(),
      sourceDatabaseSha256: hashFileSha256(databasePath),
      sessions: Object.fromEntries(sessionRows.map((row) => [
        row.sessionId,
        { rawTokens: toNumber(row.rawTokens) },
      ])),
      daily: Object.fromEntries(dailyRows.map((row) => [
        row.day,
        {
          rawTokens: toNumber(row.rawTokens),
          effectiveTokens: toNumber(row.effectiveTokens),
          sessionCount: toNumber(row.sessionCount),
        },
      ])),
    };
  } finally {
    database.close();
  }
}

export function writeUsageHistorySupplement({ outputPath, snapshot }) {
  if (!outputPath) {
    throw new Error("outputPath 不能为空");
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  writeTextAtomic(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`);
  return { outputPath };
}

function listUsageEventFiles(dataDir) {
  const roots = [];
  const current = path.join(dataDir, "events");
  const backup = path.join(dataDir, "events-backup");
  if (fs.existsSync(current)) roots.push({ root: current, kind: "current" });
  if (fs.existsSync(backup)) roots.push({ root: backup, kind: "backup" });
  for (const entry of fs.readdirSync(dataDir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith("events-archive-")) {
      roots.push({
        root: path.join(dataDir, entry.name),
        kind: "archive",
      });
    }
  }

  const files = [];
  for (const source of roots.sort((left, right) => left.root.localeCompare(right.root))) {
    const pending = [source.root];
    while (pending.length > 0) {
      const directory = pending.pop();
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          pending.push(entryPath);
        } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
          files.push({ filePath: entryPath, kind: source.kind });
        }
      }
    }
  }
  return files.sort((left, right) => left.filePath.localeCompare(right.filePath));
}

function initializeRecoveryDatabase(database) {
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    CREATE TABLE IF NOT EXISTS metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scan_files (
      source_file TEXT PRIMARY KEY,
      source_kind TEXT NOT NULL,
      snapshot_bytes INTEGER NOT NULL,
      modified_at TEXT NOT NULL,
      line_count INTEGER NOT NULL,
      token_event_count INTEGER NOT NULL,
      inserted_event_count INTEGER NOT NULL,
      duplicate_event_count INTEGER NOT NULL,
      parse_error_count INTEGER NOT NULL,
      oversized_line_count INTEGER NOT NULL,
      completed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS token_events (
      fingerprint TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      hour TEXT NOT NULL,
      day TEXT NOT NULL,
      raw_tokens INTEGER NOT NULL,
      effective_tokens INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL,
      cached_input_tokens INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL,
      reasoning_output_tokens INTEGER NOT NULL,
      mode TEXT NOT NULL,
      first_source_file TEXT NOT NULL,
      first_source_line INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS token_events_day_idx
      ON token_events(day);
    CREATE INDEX IF NOT EXISTS token_events_hour_idx
      ON token_events(hour);
    CREATE INDEX IF NOT EXISTS token_events_session_idx
      ON token_events(session_id);
    CREATE INDEX IF NOT EXISTS token_events_timestamp_idx
      ON token_events(timestamp);
    CREATE TABLE IF NOT EXISTS scan_anomalies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_file TEXT NOT NULL,
      source_line INTEGER NOT NULL,
      kind TEXT NOT NULL,
      detail TEXT NOT NULL
    );
  `);
}

function loadProductionLedgerAnalysis(productionLedgerPath, timeZone) {
  if (!productionLedgerPath || !fs.existsSync(productionLedgerPath)) {
    return {
      filePath: productionLedgerPath ? path.resolve(productionLedgerPath) : null,
      version: null,
      sessionCount: 0,
      lifecycleRawTokens: 0,
      hourlyRawTokens: 0,
      hourlyEffectiveTokens: 0,
      firstHour: null,
      lastHour: null,
      daily: [],
    };
  }
  const snapshot = JSON.parse(fs.readFileSync(productionLedgerPath, "utf8"));
  const lifecycleRawTokens = Object.values(snapshot.sessions ?? {}).reduce(
    (total, session) => total + tokenCount(
      session?.rawTotalTokens ?? session?.totalTokens,
    ),
    0,
  );
  const rawHourly = snapshot.rawHourlyBuckets ?? snapshot.hourlyBuckets ?? {};
  const effectiveHourly = snapshot.hourlyBuckets ?? {};
  const daily = new Map();
  const addHourly = (buckets, field) => {
    for (const [hour, value] of Object.entries(buckets)) {
      const timestampMs = Date.parse(hour);
      if (!Number.isFinite(timestampMs)) continue;
      const day = dayKey(timestampMs, timeZone);
      const item = daily.get(day) ?? {
        day,
        rawTokens: 0,
        effectiveTokens: 0,
      };
      item[field] += tokenCount(value);
      daily.set(day, item);
    }
  };
  addHourly(rawHourly, "rawTokens");
  addHourly(effectiveHourly, "effectiveTokens");
  const hours = [...new Set([
    ...Object.keys(rawHourly),
    ...Object.keys(effectiveHourly),
  ])].sort();
  return {
    filePath: path.resolve(productionLedgerPath),
    version: snapshot.version ?? null,
    sessionCount: Object.keys(snapshot.sessions ?? {}).length,
    lifecycleRawTokens,
    hourlyRawTokens: Object.values(rawHourly).reduce(
      (total, value) => total + tokenCount(value),
      0,
    ),
    hourlyEffectiveTokens: Object.values(effectiveHourly).reduce(
      (total, value) => total + tokenCount(value),
      0,
    ),
    firstHour: hours[0] ?? null,
    lastHour: hours.at(-1) ?? null,
    daily: [...daily.values()].sort((left, right) => left.day.localeCompare(right.day)),
  };
}

function buildSessionCoverage(database, productionLedgerPath) {
  const recoveredRows = database.prepare(`
    SELECT session_id AS sessionId, COALESCE(SUM(raw_tokens), 0) AS rawTokens
    FROM token_events
    GROUP BY session_id
  `).all();
  const recovered = new Map(
    recoveredRows.map((row) => [row.sessionId, toNumber(row.rawTokens)]),
  );
  let snapshot = {};
  if (productionLedgerPath && fs.existsSync(productionLedgerPath)) {
    snapshot = JSON.parse(fs.readFileSync(productionLedgerPath, "utf8"));
  }
  const production = new Map(
    Object.entries(snapshot.sessions ?? {}).map(([sessionId, session]) => [
      sessionId,
      tokenCount(session?.rawTotalTokens ?? session?.totalTokens),
    ]),
  );
  const union = new Set([...production.keys(), ...recovered.keys()]);
  const result = {
    unionSessionCount: union.size,
    productionSessionCount: production.size,
    recoveredSessionCount: recovered.size,
    overlappingSessionCount: 0,
    productionOnlySessionCount: 0,
    recoveredOnlySessionCount: 0,
    recoveredHigherSessionCount: 0,
    productionHigherSessionCount: 0,
    equalSessionCount: 0,
    productionOnlyRawTokens: 0,
    recoveredOnlyRawTokens: 0,
    recoveredHigherRawDelta: 0,
    productionHigherRawDelta: 0,
    conservativeUnionRawTokens: 0,
    conservativeUnionDeltaFromProduction: 0,
  };

  for (const sessionId of union) {
    const hasProduction = production.has(sessionId);
    const hasRecovered = recovered.has(sessionId);
    const productionRaw = production.get(sessionId) ?? 0;
    const recoveredRaw = recovered.get(sessionId) ?? 0;
    result.conservativeUnionRawTokens += Math.max(
      productionRaw,
      recoveredRaw,
    );
    if (hasProduction && hasRecovered) {
      result.overlappingSessionCount += 1;
      if (recoveredRaw > productionRaw) {
        result.recoveredHigherSessionCount += 1;
        result.recoveredHigherRawDelta += recoveredRaw - productionRaw;
      } else if (productionRaw > recoveredRaw) {
        result.productionHigherSessionCount += 1;
        result.productionHigherRawDelta += productionRaw - recoveredRaw;
      } else {
        result.equalSessionCount += 1;
      }
    } else if (hasProduction) {
      result.productionOnlySessionCount += 1;
      result.productionOnlyRawTokens += productionRaw;
    } else {
      result.recoveredOnlySessionCount += 1;
      result.recoveredOnlyRawTokens += recoveredRaw;
    }
  }
  result.conservativeUnionDeltaFromProduction = Math.max(
    0,
    result.conservativeUnionRawTokens
      - [...production.values()].reduce((total, value) => total + value, 0),
  );
  return result;
}

function buildAnalysisMarkdown(analysis) {
  const lines = [
    "# Gateway 历史用量独立账本分析",
    "",
    `- 生成时间：${analysis.generatedAt}`,
    `- SQLite 完整性：${analysis.integrityCheck}`,
    `- 扫描文件：${formatInteger(analysis.scan.fileCount)}`,
    `- 扫描快照：${formatBytes(analysis.scan.snapshotBytes)}`,
    `- 扫描行数：${formatInteger(analysis.scan.lineCount)}`,
    `- 发现 Token 事件：${formatInteger(analysis.scan.tokenEventCount)}`,
    `- 去重后事件：${formatInteger(analysis.recovered.eventCount)}`,
    `- 重复事件：${formatInteger(analysis.scan.duplicateEventCount)}`,
    `- JSON 解析异常：${formatInteger(analysis.scan.parseErrorCount)}`,
    `- 时间冲突组：${formatInteger(analysis.scan.timeConflictCount)}`,
    "",
    "## 恢复结果",
    "",
    `- 日期范围：${analysis.recovered.firstTimestamp ?? "无"} 至 ${analysis.recovered.lastTimestamp ?? "无"}`,
    `- 活跃日期：${formatInteger(analysis.recovered.activeDayCount)}`,
    `- 会话数量：${formatInteger(analysis.recovered.sessionCount)}`,
    `- 有时间证据的原始 Token：${formatInteger(analysis.recovered.rawTokens)}`,
    `- 有时间证据的有效 Token：${formatInteger(analysis.recovered.effectiveTokens)}`,
    `- 生产生命周期累计：${formatInteger(analysis.production.lifecycleRawTokens)}`,
    `- 仍无法归日的生命周期 Token：${formatInteger(analysis.comparison.unattributedLifecycleRawTokens)}`,
    `- 恢复覆盖率：${analysis.comparison.recoveredLifecyclePercent}%`,
    `- 生产与恢复会话并集：${formatInteger(analysis.comparison.sessionCoverage.unionSessionCount)}`,
    `- 仅恢复账本存在的历史会话：${formatInteger(analysis.comparison.sessionCoverage.recoveredOnlySessionCount)}`,
    `- 按会话取两边较大值的保守历史总量：${formatInteger(analysis.comparison.sessionCoverage.conservativeUnionRawTokens)}`,
    `- 相比生产累计新增的历史证据：${formatInteger(analysis.comparison.sessionCoverage.conservativeUnionDeltaFromProduction)}`,
    "",
    "> 独立账本只统计存在原始 Token 事件证据的数据。保守历史总量按会话取生产快照与恢复事件累计的较大值，不会把同一会话两边直接相加；仍无法归日的部分不会平均分摊或估算补齐。",
    "",
    "## 来源统计",
    "",
    "| 来源 | 文件 | 快照大小 | Token 事件 | 新增 | 重复 | 解析异常 |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...analysis.scan.sources.map((item) => (
      `| ${item.sourceKind} | ${formatInteger(item.fileCount)} | ${formatBytes(item.snapshotBytes)} | ${formatInteger(item.tokenEventCount)} | ${formatInteger(item.insertedEventCount)} | ${formatInteger(item.duplicateEventCount)} | ${formatInteger(item.parseErrorCount)} |`
    )),
    "",
    "## 每日恢复用量",
    "",
    "| 日期 | 事件 | 会话 | 原始 Token | 有效 Token |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...analysis.daily.map((item) => (
      `| ${item.day} | ${formatInteger(item.eventCount)} | ${formatInteger(item.sessionCount)} | ${formatInteger(item.rawTokens)} | ${formatInteger(item.effectiveTokens)} |`
    )),
    "",
  ];
  return `${lines.join("\n")}\n`;
}

function normalizeSqliteRow(row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      typeof value === "bigint" ? Number(value) : value,
    ]),
  );
}

function toNumber(value) {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function formatInteger(value) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(value);
}

function formatBytes(value) {
  if (value < 1024) return `${value} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let current = value;
  let unit = "B";
  for (const candidate of units) {
    current /= 1024;
    unit = candidate;
    if (current < 1024) break;
  }
  return `${current.toFixed(current >= 10 ? 1 : 2)} ${unit}`;
}

function writeTextAtomic(filePath, content) {
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, content, "utf8");
    fs.renameSync(temporaryPath, filePath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
}

function setMetadata(database, key, value) {
  database.prepare(`
    INSERT INTO metadata (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value);
}

function truncateDetail(value) {
  return value.length <= 500 ? value : `${value.slice(0, 497)}...`;
}

function readJsonPayload(payload) {
  if (isRecord(payload?.jsonPayload)) {
    return payload.jsonPayload;
  }
  if (typeof payload?.chunk !== "string" || payload.chunk.length === 0) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(payload.chunk);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function dayKey(timestampMs, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestampMs));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDayKey(value, dayOffset) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!matched) {
    throw new Error(`日期格式错误：${value}`);
  }
  const date = new Date(Date.UTC(
    Number(matched[1]),
    Number(matched[2]) - 1,
    Number(matched[3]),
  ));
  date.setUTCDate(date.getUTCDate() + dayOffset);
  return date.toISOString().slice(0, 10);
}

function hashFileSha256(filePath) {
  const hash = createHash("sha256");
  const descriptor = fs.openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    do {
      bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytesRead > 0) {
        hash.update(buffer.subarray(0, bytesRead));
      }
    } while (bytesRead > 0);
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest("hex");
}

function tokenCount(value) {
  const parsed = typeof value === "number"
    ? value
    : Number.parseInt(value?.toString() ?? "", 10);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function textOrEmpty(value) {
  return typeof value === "string" ? value : "";
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
