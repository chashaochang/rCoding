import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GatewayMemoryStore } from "./gateway-memory-store.js";
import type { MemoryEntryInput, MemoryJobInput } from "./gateway-memory-types.js";

function entry(text = "偏好使用中文交流",projectId: string | null = null, eventId = "source-1"): MemoryEntryInput {
  return { kind: "preference",scope: projectId ? "project" : "personal",projectId,subject: "语言习惯",text,aliases: ["中文"],source: { eventId,role: "manual",excerpt: text,observedAt: "2026-11-19T00:00:00.000Z" } };
}
async function fixture(run: (store: GatewayMemoryStore,databasePath: string) => Promise<void>): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"rcoding-unified-memory-"));
  const databasePath = path.join(root,"memory.sqlite");
  const store = new GatewayMemoryStore(databasePath);
  try { await store.ready(); await run(store,databasePath); }
  finally { await store.close(); await fs.rm(root,{ recursive: true,force: true }); }
}
async function automatic(store: GatewayMemoryStore,budget = 10000) {
  const current = await store.getSettings();
  return await store.updateSettings({ mode: "automatic",providerId: "p",model: "m",monthlyTokenBudget: budget },current.revision);
}
async function job(store: GatewayMemoryStore,key: string,reservedTokens = 100): Promise<MemoryJobInput> {
  return { dedupeKey: key,text: "偏好使用中文交流",source: entry().source,projectId: null,reason: "automatic",policyRevision: (await store.getSettings()).revision,providerId: "p",model: "m",reservedTokens };
}

test("统一记忆默认关闭，数据和上下文用量在 Worker 重开后保留",async () => {
  await fixture(async (store,databasePath) => {
    assert.equal((await store.getSettings()).mode,"off");
    assert.equal(Object.hasOwn(await store.getSettings(), "allowedProviderIds"),false);
    const saved = await store.saveEntry(entry());
    await store.setContextState("session",{ entries: [{ id: saved.id,version: 1 }],estimatedTokens: 123 });
    await store.close();
    const reopened = new GatewayMemoryStore(databasePath);
    try {
      assert.equal((await reopened.getEntry(saved.id))?.text,saved.text);
      assert.equal((await reopened.getContextState("session"))?.estimatedTokens,123);
    } finally { await reopened.close(); }
  });
});

test("星系只返回有效节点的短元数据，分类计数、分页和遗忘一致", async () => fixture(async store => {
  for (let i=0; i<205; i++) await store.saveEntry({ ...entry(`仅详情可见的正文${i}`,null,`graph-${i}`), subject: `星系样本${i}`, kind: i%2 ? "resource" : "preference" });
  await store.saveEntry({ ...entry("已过期的临时资料"), kind: "temporary", expiresAt: "2020-01-01T00:00:00.000Z" });
  const page = await store.graph({ limit: 10000 });
  assert.equal(page.items.length,200); assert.equal(page.total,205); assert.equal(page.activeTotal,205);
  assert.equal((await store.getStats()).activeEntries,205);
  assert.equal(page.counts.temporary,0); assert.equal(page.counts.preference,103); assert.equal(page.counts.resource,102);
  assert.doesNotMatch(JSON.stringify(page),/仅详情|已过期|"excerpt":|"source":|"text":/);
  assert.equal((await store.graph({ offset:200 })).items.length,5);
  const filtered = await store.graph({ kind:"resource" });
  assert.equal(filtered.total,102); assert.equal(filtered.activeTotal,205);
  const found = await store.graph({ query:"星系样本204" }); assert.equal(found.total,1);
  await store.forgetEntry(found.items[0].id,1);
  assert.equal((await store.graph({ query:"星系样本204" })).total,0);
}));

test("自动项目登记幂等且显式归属优先，不推进无关任务策略版本", async () => fixture(async store => {
  const revision = (await store.getSettings()).revision;
  const [a,b] = await Promise.all([store.ensureWorkspaceProject("s1","/synthetic/project"), store.ensureWorkspaceProject("s2","/synthetic/project")]);
  assert.equal(a?.id,b?.id); assert.equal((await store.listProjects()).length,1);
  assert.equal((await store.getSettings()).revision,revision);
  await store.bindSession("explicit",null);
  assert.equal(await store.ensureWorkspaceProject("explicit","/synthetic/project"),null);
  assert.equal(await store.ensureWorkspaceProject("invalid","relative"),null);
}));

test("v3升级保留模型、记忆及累计上下文，移除Provider范围并过滤过期资料", async () => fixture(async (store,databasePath) => {
  const configured = await automatic(store);
  const saved = await store.saveEntry(entry());
  await store.saveEntry({ ...entry("已过期的资料"),kind: "temporary",expiresAt: "2020-01-01T00:00:00.000Z" });
  await store.setContextState("existing",{ entries: [{ id: saved.id,version: 1 }],estimatedTokens: 120 });
  await store.close();
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(databasePath);
  db.prepare("UPDATE settings SET json=? WHERE id=1").run(JSON.stringify({ ...configured,allowedProviderIds: ["previous-provider"] }));
  db.exec("DROP INDEX entries_expiry; ALTER TABLE entries DROP COLUMN expires_at; PRAGMA user_version=3");
  db.close();
  const reopened = new GatewayMemoryStore(databasePath);
  try {
    const settings = await reopened.getSettings();
    assert.deepEqual(settings,{ ...configured,revision: configured.revision+1 });
    assert.equal((await reopened.getEntry(saved.id))?.text,saved.text);
    assert.equal((await reopened.getContextState("existing"))?.estimatedTokens,120);
    assert.deepEqual((await reopened.graph()).items.map(node => node.id),[saved.id]);
  } finally { await reopened.close(); }
}));

test("中文短词、混合路径、精确别名、项目隔离及分页均可用",async () => {
  await fixture(async (store) => {
    const first = await store.saveProject({ name: "项目甲",workspacePaths: ["/synthetic/one"] });
    const second = await store.saveProject({ name: "项目乙",workspacePaths: ["/synthetic/two"] });
    const resource = await store.saveEntry({ ...entry("构建目录 /opt/Flutter/3.44.0",first.id),kind: "resource",subject: "苹果构建服务器",aliases: ["104","构建机"],resource: { type: "server",name: "Mac" } });
    await store.saveEntry(entry("另一项目专用路径",second.id,"source-2"));
    const personal = await store.saveEntry(entry());
    assert.equal((await store.searchEntries({ query: "构建",projectId: first.id }))[0]?.id,resource.id);
    assert.equal((await store.searchEntries({ query: "104",projectId: first.id }))[0]?.id,resource.id);
    assert.equal((await store.searchEntries({ query: "Flutter",projectId: first.id }))[0]?.id,resource.id);
    assert.equal((await store.searchEntries({ query: "104",projectId: second.id })).length,0);
    assert.equal((await store.searchEntries({ query: "",projectId: null }))[0]?.id,personal.id);
    assert.equal((await store.listEntries({ limit: 10000 })).limit,100);
    const page = await store.listEntries({ limit: 1,offset: 1 });
    assert.equal(page.items.length,1); assert.equal(page.total,3);
    await assert.doesNotReject(store.listEntries({ query: '" OR * -- 构建' }));
    assert.equal((await store.listEntries()).total,3);
  });
});

test("管理搜索取词交集缩小同名样本，运行时仍按词并集召回",async () => {
  await fixture(async (store) => {
    const first = await store.saveEntry({ ...entry(),subject: "分页样本01",aliases: [] });
    const second = await store.saveEntry({ ...entry(),subject: "分页样本02",aliases: [] });
    assert.deepEqual((await store.listEntries({ query: "分页样本01" })).items.map((item) => item.id),[first.id]);
    assert.deepEqual((await store.listEntries({ query: "分页样本02" })).items.map((item) => item.id),[second.id]);
    assert.equal((await store.listEntries({ query: "分页样本" })).total,2);
    assert.deepEqual(new Set((await store.searchEntries({ query: "分页样本01 未记录关键词",projectId: null })).map((item) => item.id)),new Set([first.id,second.id]));
  });
});

test("乐观纠错阻止覆盖，同轮同版本使用幂等并跨版本累计",async () => {
  await fixture(async (store) => {
    const saved = await store.saveEntry(entry());
    const use = { sessionId: "s",turnId: "t",providerId: "p",entries: [{ id: saved.id,version: saved.version }],estimatedTokens: 20 };
    await Promise.all([store.recordUse(use),store.recordUse(use)]);
    assert.equal((await store.getEntry(saved.id))?.useCount,1);
    const updated = await store.saveEntry(entry("优先使用简体中文"),saved.id,1);
    await assert.rejects(store.saveEntry(entry("过期改动"),saved.id,1),/memory_conflict/);
    await store.recordUse({ ...use,entries: [{ id: saved.id,version: updated.version }] });
    assert.equal((await store.getEntry(saved.id))?.useCount,2);
    assert.equal((await store.getStats()).totalUses,2);
  });
});

test("纠错或关闭后在途任务丢弃，实际消耗仍计入月统计",async () => {
  await fixture(async (store) => {
    await automatic(store);
    const saved = await store.saveEntry(entry());
    const queued = await store.enqueueJob(await job(store,"stale"));
    assert.ok(queued);
    assert.equal((await store.claimJob())?.id,queued.id);
    await store.saveEntry(entry("用户现在改用英语"),saved.id,1);
    const finished = await store.finishJob({ id: queued.id,state: "completed",candidates: [{ entry: entry("旧任务误覆写"),targetId: saved.id,expectedVersion: 1 }],usage: { inputTokens: 50,outputTokens: 20,cachedInputTokens: 10 } });
    assert.equal(finished.state,"discarded");
    assert.equal((await store.getEntry(saved.id))?.text,"用户现在改用英语");
    assert.equal((await store.getStats()).usage.budgetUsedTokens,70);
    const next = await store.enqueueJob(await job(store,"close"));
    assert.ok(next); await store.claimJob();
    const settings = await store.getSettings(); await store.updateSettings({ mode: "off" },settings.revision);
    assert.equal((await store.finishJob({ id: next.id,state: "completed",candidates: [{ entry: entry("不得写入") }],usage: { inputTokens: 10,outputTokens: 2,cachedInputTokens: null } })).state,"discarded");
    assert.equal((await store.getStats()).usage.inputTokens,60);
  });
});

test("遗忘清除正文与索引，清理同源任务且迟到结果不会重新保存",async () => {
  await fixture(async (store) => {
    await automatic(store);
    const saved = await store.saveEntry(entry("需要忘记的特有内容"));
    const queued = await store.enqueueJob(await job(store,"forgotten"));
    assert.ok(queued); await store.claimJob();
    await store.forgetEntry(saved.id,1);
    assert.equal(await store.getEntry(saved.id),null);
    assert.equal((await store.searchEntries({ query: "特有内容",projectId: null })).length,0);
    assert.equal((await store.listJobs()).items[0].text,"");
    assert.equal((await store.listJobs()).items[0].source.excerpt,"");
    assert.equal((await store.finishJob({ id: queued.id,state: "completed",candidates: [{ entry: entry("需要忘记的特有内容") }],usage: { inputTokens: 1,outputTokens: 2,cachedInputTokens: 0 } })).state,"discarded");
    assert.equal(await store.enqueueJob(await job(store,"forgotten-relearn")),null);
    assert.equal((await store.listEntries()).total,0);
  });
});

test("未知与进行中调用保留预算，重启恢复不重试未知调用",async () => {
  await fixture(async (store) => {
    await automatic(store,150);
    const first = await store.enqueueJob(await job(store,"one",100));
    const second = await store.enqueueJob(await job(store,"two",100));
    assert.ok(first && second);
    await store.claimJob();
    assert.equal(await store.claimJob(),null);
    assert.equal((await store.getStats()).usage.budgetUsedTokens,100);
    await store.recoverJobs();
    assert.equal((await store.listJobs({ state: "failed" })).items[0].errorCode,"memory_job_interrupted");
    assert.equal((await store.getStats()).usage.unknownJobs,1);
    assert.equal((await store.getStats()).usage.inputTokens,null);
    assert.equal(await store.claimJob(),null);
    assert.equal((await store.listJobs({ state: "pending" })).total,1);
    assert.equal((await store.enqueueJob(await job(store,"one",100)))?.id,first.id);
  });
});

test("项目路径必须明确绑定，重新绑定让旧整理策略失效",async () => {
  await fixture(async (store) => {
    const p = await store.saveProject({ name: "项目",workspacePaths: ["/synthetic/work"] });
    assert.equal((await store.resolveProject("s","/synthetic/work/"))?.id,p.id);
    assert.equal(await store.resolveProject("s","/synthetic/work/other"),null);
    const before = (await store.getSettings()).revision;
    await store.bindSession("s",null);
    assert.equal(await store.resolveProject("s","/synthetic/work"),null);
    assert.ok((await store.getSettings()).revision > before);
    await assert.rejects(store.saveProject({ name: "另一个",workspacePaths: ["/synthetic/work"] }),/memory_project_conflict/);
  });
});

test("有效整理原子保存候选，失败候选不抹掉调用计量",async () => {
  await fixture(async (store) => {
    await automatic(store);
    const queued = await store.enqueueJob(await job(store,"save"));
    assert.ok(queued); await store.claimJob();
    const finished = await store.finishJob({ id: queued.id,state: "completed",candidates: [{ entry: entry() },{ entry: entry("无效更新"),targetId: "missing",expectedVersion: 1 }],usage: { inputTokens: 20,outputTokens: 10,cachedInputTokens: null } });
    assert.equal(finished.savedCount,1);
    assert.equal((await store.listEntries()).total,1);
    assert.equal((await store.getStats()).usage.measuredJobs,1);
  });
});

test("部分实测usage单独保留，缺失项不当成零且预算不低于已知消耗",async () => {
  await fixture(async (store) => {
    await automatic(store);
    const queued = await store.enqueueJob(await job(store,"partial",100));
    assert.ok(queued); await store.claimJob();
    await store.finishJob({ id: queued.id,state: "failed",usage: { inputTokens: 120,outputTokens: null,cachedInputTokens: null } });
    const usage = (await store.getStats()).usage;
    assert.equal(usage.inputTokens,120);
    assert.equal(usage.outputTokens,null);
    assert.equal(usage.unknownJobs,1);
    assert.equal(usage.budgetUsedTokens,120);
  });
});

test("策略更改立即清理pending和paused任务，关闭后不等待下次claim",async () => {
  await fixture(async (store) => {
    await automatic(store);
    const paused = await store.enqueueJob(await job(store,"paused-policy"));
    assert.ok(paused); await store.claimJob();
    await store.finishJob({ id: paused.id,state: "paused",usage: { inputTokens: null,outputTokens: null,cachedInputTokens: null },errorCode: "model_unavailable" });
    assert.ok(await store.enqueueJob(await job(store,"pending-policy")));
    const settings = await store.getSettings();
    await store.updateSettings({ mode: "off" },settings.revision);
    assert.equal((await store.listJobs({ state: "pending" })).total,0);
    assert.equal((await store.listJobs({ state: "paused" })).total,0);
    assert.equal((await store.listJobs({ state: "discarded" })).total,2);
    assert.equal((await store.getStats()).usage.unknownJobs,1);
  });
});

test("恢复时保留有效pending，paused明确丢弃并保留其预算占用",async () => {
  await fixture(async (store) => {
    await automatic(store);
    const paused = await store.enqueueJob(await job(store,"paused-recovery"));
    assert.ok(paused); await store.claimJob();
    await store.finishJob({ id: paused.id,state: "paused",usage: { inputTokens: null,outputTokens: null,cachedInputTokens: null } });
    const pending = await store.enqueueJob(await job(store,"pending-recovery"));
    assert.ok(pending);
    await store.recoverJobs();
    assert.equal((await store.listJobs({ state: "paused" })).total,0);
    assert.equal((await store.listJobs({ state: "discarded" })).items[0].errorCode,"memory_job_paused_no_retry");
    assert.equal((await store.claimJob())?.id,pending.id);
    assert.equal((await store.getStats()).usage.budgetUsedTokens,200);
  });
});

test("v1历史任务迁移为月汇总，部分计量、跨月与后续更新保持一致",async () => {
  await fixture(async (store,databasePath) => {
    await store.close();
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(databasePath);
    db.exec("DROP TRIGGER jobs_account_insert; DROP TRIGGER jobs_account_update; DROP TRIGGER jobs_account_delete; DROP TABLE job_counts; DROP TABLE job_monthly_usage; PRAGMA user_version=1;");
    const month = new Date().toISOString().slice(0,7);
    const add = db.prepare("INSERT INTO jobs(id,dedupe_key,state,source_id,started_at,created_at,json) VALUES(?,?,?,?,?,?,?)");
    for (const [id,state,usage,startedAt] of [
      ["measured","completed",{ inputTokens: 10,outputTokens: 5,cachedInputTokens: 2 },`${month}-01T00:00:00.000Z`],
      ["partial","failed",{ inputTokens: 7,outputTokens: null,cachedInputTokens: null },`${month}-01T00:00:00.000Z`],
      ["running","running",{ inputTokens: null,outputTokens: null,cachedInputTokens: null },`${month}-01T00:00:00.000Z`],
      ["old","completed",{ inputTokens: 1000,outputTokens: 500,cachedInputTokens: 0 },"2000-01-01T00:00:00.000Z"],
    ] as const) {
      const row = { id,dedupeKey: id,state,usage,startedAt,createdAt: startedAt,finishedAt: null,source: entry().source,text: "中文交流",projectId: null,reason: "automatic",policyRevision: 1,providerId: "p",model: "m",reservedTokens: 100,savedCount: 0,errorCode: null };
      add.run(id,id,state,row.source.eventId,startedAt,startedAt,JSON.stringify(row));
    }
    db.close();
    const reopened = new GatewayMemoryStore(databasePath);
    try {
      const before = await reopened.getStats();
      assert.equal(before.jobs.completed,2);
      assert.equal(before.usage.inputTokens,17);
      assert.equal(before.usage.outputTokens,5);
      assert.equal(before.usage.cachedInputTokens,2);
      assert.equal(before.usage.measuredJobs,1);
      assert.equal(before.usage.unknownJobs,2);
      assert.equal(before.usage.budgetUsedTokens,215);
      await reopened.finishJob({ id: "running",state: "completed",usage: { inputTokens: 1,outputTokens: 2,cachedInputTokens: null } });
      const after = await reopened.getStats();
      assert.equal(after.usage.inputTokens,18);
      assert.equal(after.usage.outputTokens,7);
      assert.equal(after.usage.measuredJobs,2);
      assert.equal(after.usage.unknownJobs,1);
      assert.equal(after.usage.budgetUsedTokens,118);
      assert.equal((await reopened.listJobs({ limit: 1000 })).limit,50);
    } finally { await reopened.close(); }
  });
});

test("记忆初始化失败后close仍正常完成并且可以重复调用",async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"rcoding-memory-unavailable-"));
  const store = new GatewayMemoryStore(root);
  try {
    await assert.rejects(store.ready(),/memory_unavailable/);
    await Promise.all([store.close(),store.close()]);
    await store.close();
  } finally { await store.close().catch(() => undefined); await fs.rm(root,{ recursive: true,force: true }); }
});

test("v2使用事件迁移保留已遗忘计量，重复轮次不增加总量和条目汇总",async () => {
  await fixture(async (store,databasePath) => {
    const saved = await store.saveEntry(entry());
    await store.close();
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(databasePath);
    db.exec("DROP TRIGGER IF EXISTS uses_account_insert; DROP TABLE IF EXISTS use_totals; DROP TABLE IF EXISTS entry_use_totals; PRAGMA user_version=2;");
    const add = db.prepare("INSERT INTO uses(session_id,turn_id,entry_id,version,provider_id,created_at) VALUES(?,?,?,?,?,?)");
    add.run("s","one",saved.id,1,"p","2026-11-01T00:00:00.000Z");
    add.run("s","two",saved.id,1,"p","2026-11-02T00:00:00.000Z");
    add.run("s","three","already-forgotten-entry",1,"p","2026-11-03T00:00:00.000Z");
    db.close();
    const reopened = new GatewayMemoryStore(databasePath);
    try {
      assert.equal((await reopened.getEntry(saved.id))?.useCount,2);
      assert.equal((await reopened.listEntries()).items[0].lastUsedAt,"2026-11-02T00:00:00.000Z");
      const before = await reopened.getStats();
      assert.equal(before.totalUses,3); assert.equal(before.usedEntries,2);
      assert.equal(before.lastUsedAt,"2026-11-03T00:00:00.000Z");
      await reopened.recordUse({ sessionId: "s",turnId: "two",providerId: "p",entries: [{ id: saved.id,version: 1 }],estimatedTokens: 10 });
      assert.equal((await reopened.getStats()).totalUses,3);
      await reopened.recordUse({ sessionId: "s",turnId: "new",providerId: "p",entries: [{ id: saved.id,version: 1 }],estimatedTokens: 10 });
      assert.equal((await reopened.getEntry(saved.id))?.useCount,3);
      await reopened.forgetEntry(saved.id,1);
      const after = await reopened.getStats();
      assert.equal(after.totalUses,4); assert.equal(after.usedEntries,2); assert.equal(after.activeEntries,0);
    } finally { await reopened.close(); }
  });
});

test("运行时写入在同一事务重验策略，关闭或修订后不保存且后台CRUD仍可用",async () => {
  await fixture(async (store) => {
    const old = await store.saveEntry(entry());
    const initial = await store.getSettings();
    const enabled = await store.updateSettings({ mode: "manual" },initial.revision);
    const current = await store.updateSettings({ mode: "off" },enabled.revision);
    await assert.rejects(store.saveEntry(entry("关闭后不能新增"),undefined,undefined,enabled.revision),/memory_policy_changed/);
    await assert.rejects(store.saveEntry(entry("关闭后不能覆盖"),old.id,old.version,enabled.revision),/memory_policy_changed/);
    await assert.rejects(store.forgetEntry(old.id,old.version,enabled.revision),/memory_policy_changed/);
    await assert.rejects(store.saveEntry(entry("同修订号的off也不能写"),undefined,undefined,current.revision),/memory_policy_changed/);
    assert.equal((await store.getEntry(old.id))?.text,old.text);
    const adminEdit = await store.saveEntry(entry("后台在off仍能编辑"),old.id,old.version);
    assert.equal(adminEdit.text,"后台在off仍能编辑");
    await store.forgetEntry(old.id,adminEdit.version);
    assert.equal((await store.listEntries()).total,0);
  });
});

test("运行时允许当前策略写入，RPC队列中先关闭再保存不会越过校验",async () => {
  await fixture(async (store) => {
    const initial = await store.getSettings();
    const enabled = await store.updateSettings({ mode: "manual" },initial.revision);
    const saved = await store.saveEntry(entry(),undefined,undefined,enabled.revision);
    assert.ok(saved.id);
    const [closed,lateSave] = await Promise.allSettled([
      store.updateSettings({ mode: "off" },enabled.revision),
      store.saveEntry(entry("在关闭之后排队的迟到写入"),undefined,undefined,enabled.revision),
    ]);
    assert.equal(closed.status,"fulfilled");
    assert.equal(lateSave.status,"rejected");
    if (lateSave.status === "rejected") assert.match(lateSave.reason.message,/memory_policy_changed/);
    assert.equal((await store.listEntries()).total,1);
  });
});
