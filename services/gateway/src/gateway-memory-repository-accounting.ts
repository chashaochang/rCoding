import type { DatabaseSync } from "node:sqlite";

const usageColumns = ["input_tokens","input_count","output_tokens","output_count","cached_tokens","cached_count","measured_jobs","unknown_jobs","budget_used"];

function usageExpressions(prefix: string): string[] {
  const input = `json_extract(${prefix}json,'$.usage.inputTokens')`;
  const output = `json_extract(${prefix}json,'$.usage.outputTokens')`;
  const cached = `json_extract(${prefix}json,'$.usage.cachedInputTokens')`;
  const measured = `(${input} IS NOT NULL AND ${output} IS NOT NULL)`;
  return [
    `coalesce(${input},0)`,`(${input} IS NOT NULL)`,
    `coalesce(${output},0)`,`(${output} IS NOT NULL)`,
    `coalesce(${cached},0)`,`(${cached} IS NOT NULL)`,measured,`NOT ${measured}`,
    `CASE WHEN ${measured} THEN ${input}+${output} ELSE max(json_extract(${prefix}json,'$.reservedTokens'),coalesce(${input},0)+coalesce(${output},0)) END`,
  ];
}

function adjustUsage(alias: "NEW" | "OLD",direction: 1 | -1): string {
  const expressions = usageExpressions(`${alias}.`).map((expression) => `(${expression})*${direction}`);
  return `INSERT INTO job_monthly_usage(month,${usageColumns.join(",")}) SELECT substr(${alias}.started_at,1,7),${expressions.join(",")} WHERE ${alias}.started_at IS NOT NULL
    ON CONFLICT(month) DO UPDATE SET ${usageColumns.map((column) => `${column}=${column}+excluded.${column}`).join(",")};`;
}

/** 计量汇总与 job 更新处于同一事务；统计和预算读取不再解析历史任务正文。 */
export function initializeMemoryAccounting(db: DatabaseSync,previousVersion: number): void {
  db.exec(`CREATE TABLE IF NOT EXISTS job_counts(state TEXT PRIMARY KEY,count INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS job_monthly_usage(month TEXT PRIMARY KEY,${usageColumns.map((column) => `${column} INTEGER NOT NULL`).join(",")});
    CREATE INDEX IF NOT EXISTS jobs_created_page ON jobs(created_at DESC,id);
    CREATE INDEX IF NOT EXISTS jobs_state_page ON jobs(state,created_at DESC,id);
    CREATE TRIGGER IF NOT EXISTS jobs_account_insert AFTER INSERT ON jobs BEGIN
      INSERT INTO job_counts(state,count) VALUES(NEW.state,1) ON CONFLICT(state) DO UPDATE SET count=count+1;
      ${adjustUsage("NEW",1)}
    END;
    CREATE TRIGGER IF NOT EXISTS jobs_account_update AFTER UPDATE ON jobs BEGIN
      INSERT INTO job_counts(state,count) VALUES(OLD.state,-1) ON CONFLICT(state) DO UPDATE SET count=count-1;
      INSERT INTO job_counts(state,count) VALUES(NEW.state,1) ON CONFLICT(state) DO UPDATE SET count=count+1;
      ${adjustUsage("OLD",-1)}
      ${adjustUsage("NEW",1)}
    END;
    CREATE TRIGGER IF NOT EXISTS jobs_account_delete AFTER DELETE ON jobs BEGIN
      INSERT INTO job_counts(state,count) VALUES(OLD.state,-1) ON CONFLICT(state) DO UPDATE SET count=count-1;
      ${adjustUsage("OLD",-1)}
    END;`);
  if (previousVersion < 2) {
    // 旧库只在迁移时聚合一次；此过程运行于 Worker，不进入每轮检索路径。
    db.exec(`DELETE FROM job_counts; DELETE FROM job_monthly_usage;
      INSERT INTO job_counts SELECT state,count(*) FROM jobs GROUP BY state;
      INSERT INTO job_monthly_usage SELECT substr(started_at,1,7),${usageExpressions("").map((expression) => `sum(${expression})`).join(",")} FROM jobs WHERE started_at IS NOT NULL GROUP BY substr(started_at,1,7);`);
  }
}

/** uses 是只追加的幂等账本；遗忘仅删除正文，汇总中的匿名 ID 和计量继续保留。 */
export function initializeMemoryUseAccounting(db: DatabaseSync,previousVersion: number): void {
  db.exec(`CREATE TABLE IF NOT EXISTS use_totals(id INTEGER PRIMARY KEY CHECK(id=1),total_uses INTEGER NOT NULL,used_entries INTEGER NOT NULL,last_used_at TEXT);
    CREATE TABLE IF NOT EXISTS entry_use_totals(entry_id TEXT PRIMARY KEY,use_count INTEGER NOT NULL,last_used_at TEXT NOT NULL);
    INSERT OR IGNORE INTO use_totals(id,total_uses,used_entries,last_used_at) VALUES(1,0,0,NULL);
    CREATE TRIGGER IF NOT EXISTS uses_account_insert AFTER INSERT ON uses BEGIN
      UPDATE use_totals SET total_uses=total_uses+1,
        used_entries=used_entries+CASE WHEN EXISTS(SELECT 1 FROM entry_use_totals WHERE entry_id=NEW.entry_id) THEN 0 ELSE 1 END,
        last_used_at=CASE WHEN last_used_at IS NULL OR last_used_at<NEW.created_at THEN NEW.created_at ELSE last_used_at END WHERE id=1;
      INSERT INTO entry_use_totals(entry_id,use_count,last_used_at) VALUES(NEW.entry_id,1,NEW.created_at)
        ON CONFLICT(entry_id) DO UPDATE SET use_count=use_count+1,last_used_at=max(last_used_at,excluded.last_used_at);
    END;`);
  if (previousVersion < 3) {
    db.exec(`DELETE FROM entry_use_totals;
      INSERT INTO entry_use_totals SELECT entry_id,count(*),max(created_at) FROM uses GROUP BY entry_id;
      UPDATE use_totals SET total_uses=(SELECT count(*) FROM uses),used_entries=(SELECT count(*) FROM entry_use_totals),last_used_at=(SELECT max(last_used_at) FROM entry_use_totals) WHERE id=1;`);
  }
}
