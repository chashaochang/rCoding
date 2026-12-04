import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { GatewayMemoryRepository } from "./gateway-memory-repository.js";
import { MEMORY_CAPTURE_MAX_BYTES, MEMORY_CAPTURE_MAX_TURNS, MEMORY_CAPTURE_QUIET_MS } from "./gateway-memory-capture-policy.js";
import type { MemoryEntryInput, MemoryJob, MemoryJobInput } from "./gateway-memory-types.js";

const usage = { inputTokens: 10,outputTokens: 3,cachedInputTokens: 0 };
const started = Date.parse("2026-11-19T08:00:00.000Z");

function fixture(run: (repository: GatewayMemoryRepository,databasePath: string) => void): void {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"rcoding-memory-capture-"));
  const databasePath = path.join(directory,"memory.sqlite");
  const repository = new GatewayMemoryRepository(databasePath);
  const initial = repository.getSettings();
  repository.updateSettings({ mode: "automatic",providerId: "curator",model: "synthetic",monthlyTokenBudget: 10_000 },initial.revision);
  try { run(repository,databasePath); }
  finally { repository.close(); fs.rmSync(directory,{ recursive: true,force: true }); }
}

function input(repository: GatewayMemoryRepository,key: string,text = "我通常使用简体中文交流。",overrides: Partial<MemoryJobInput> = {}): MemoryJobInput {
  const source = { eventId: key,sessionId: "session",turnId: key,role: "user" as const,
    excerpt: text.slice(0,1000),observedAt: new Date().toISOString() };
  return { dedupeKey: key,text,source,projectId: null,reason: "automatic",policyRevision: repository.getSettings().revision,
    providerId: "curator",model: "synthetic",reservedTokens: 100,captureKey: "session-source-provider-project-policy",
    captureTurns: [{ text,source }],readyAt: new Date(Date.now()+MEMORY_CAPTURE_QUIET_MS).toISOString(),...overrides };
}

function entry(job: MemoryJob,index = 0,text?: string): MemoryEntryInput {
  const turn = job.captureTurns?.[index] ?? { text: job.text,source: job.source };
  return { kind: "preference",scope: "personal",projectId: null,subject: "交流习惯",text: text ?? turn.text,aliases: [],
    source: { ...turn.source,excerpt: turn.text } };
}

test("连续输入按空闲窗口合并，非首轮 ACK 幂等且捕获材料不能被召回",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    const first = repository.enqueueJob(input(repository,"first"))!;
    t.mock.timers.tick(60_000);
    const secondInput = input(repository,"second","我的电视已经安装了播放器。");
    const second = repository.enqueueJob(secondInput)!;
    assert.equal(second.id,first.id);
    assert.deepEqual(second.captureTurns?.map(turn => turn.source.eventId),["first","second"]);
    assert.equal(repository.enqueueJob(secondInput)?.id,first.id);
    assert.equal(repository.listJobs().items[0].captureTurns?.length,2);
    assert.equal(repository.listEntries().total,0);
    assert.deepEqual(repository.searchEntries({ query: "播放器",projectId: null }),[]);
    assert.equal(repository.getStats().usage.budgetUsedTokens,0);
    t.mock.timers.tick(MEMORY_CAPTURE_QUIET_MS-1);
    assert.equal(repository.claimJob(),null);
    t.mock.timers.tick(1);
    const claimed = repository.claimJob()!;
    assert.equal(claimed.id,first.id);
    assert.equal(claimed.text,first.text+"\n"+secondInput.text);
    assert.equal(repository.getStats().usage.budgetUsedTokens,100);
    assert.equal(repository.claimJob(),null);
  });
});

test("六轮触发提前整理，第七轮另开批且不能追加正在执行的批次",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    let full: MemoryJob | null = null;
    for (let i=0; i<MEMORY_CAPTURE_MAX_TURNS; i++) full = repository.enqueueJob(input(repository,`turn-${i}`,`长期偏好原文第${i}轮。`));
    assert.equal(full?.captureTurns?.length,MEMORY_CAPTURE_MAX_TURNS);
    const seventh = repository.enqueueJob(input(repository,"seventh"))!;
    assert.notEqual(seventh.id,full?.id);
    assert.equal(repository.claimJob()?.id,full?.id);
    const eighth = repository.enqueueJob(input(repository,"eighth"))!;
    assert.equal(eighth.id,seventh.id);
    assert.equal(eighth.captureTurns?.length,2);
    assert.equal(repository.listJobs({ state: "running" }).items[0].captureTurns?.length,MEMORY_CAPTURE_MAX_TURNS);
  });
});

test("字节满载另开批并保留原文，单条达到上限直接就绪",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    const text = "资".repeat(MEMORY_CAPTURE_MAX_BYTES/6);
    const first = repository.enqueueJob(input(repository,"large-first",text))!;
    const second = repository.enqueueJob(input(repository,"large-second",text))!;
    assert.notEqual(first.id,second.id);
    assert.equal(repository.claimJob()?.id,first.id);
    assert.equal(repository.listJobs().items.find(job => job.id === first.id)?.text,text);
    assert.equal(second.text,text);
    repository.finishJob({ id: first.id,state: "completed",usage });
    const exact = repository.enqueueJob(input(repository,"exact","a".repeat(MEMORY_CAPTURE_MAX_BYTES),{ captureKey: "exact" }))!;
    assert.equal(repository.claimJob()?.id,exact.id);
    assert.throws(() => repository.enqueueJob(input(repository,"oversized","a".repeat(MEMORY_CAPTURE_MAX_BYTES+1))),/memory_job_invalid/);
  });
});

test("会话、来源 Provider 的捕获键、项目及策略修订隔离，旧单条任务仍可立即领取",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    const project = repository.saveProject({ name: "合成项目",workspacePaths: ["/synthetic/capture"] });
    const first = repository.enqueueJob(input(repository,"same-key"))!;
    const differentSession = input(repository,"other-session");
    differentSession.source.sessionId = "other-session";
    assert.notEqual(repository.enqueueJob(differentSession)?.id,first.id);
    assert.notEqual(repository.enqueueJob(input(repository,"other-provider",undefined,{ captureKey: "different-source-provider" }))?.id,first.id);
    assert.notEqual(repository.enqueueJob(input(repository,"other-project",undefined,{ projectId: project.id }))?.id,first.id);
    assert.equal(repository.listJobs({ state: "pending" }).total,4);
    const settings = repository.getSettings();
    repository.updateSettings({},settings.revision);
    assert.equal(repository.listJobs({ state: "discarded" }).total,4);
    const next = repository.enqueueJob(input(repository,"new-policy"))!;
    assert.notEqual(next.id,first.id);
    const legacy = input(repository,"legacy");
    delete legacy.captureKey; delete legacy.captureTurns; delete legacy.readyAt;
    const old = repository.enqueueJob(legacy)!;
    assert.equal(repository.claimJob()?.id,old.id);
  });
});

test("完成时允许非首轮来源，拒绝跨批次、伪造来源及引用其他轮次的证据",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    repository.enqueueJob(input(repository,"source-first","我平常更喜欢简短答复。"));
    repository.enqueueJob(input(repository,"source-second","我的电视已经安装了播放器。"));
    t.mock.timers.tick(MEMORY_CAPTURE_QUIET_MS);
    const job = repository.claimJob()!;
    const legitimate = entry(job,1,"用户的电视已安装播放器。");
    const foreign = { ...legitimate,source: { ...legitimate.source,eventId: "foreign-source" } };
    const spoofed = { ...legitimate,source: { ...legitimate.source,sessionId: "another-session" } };
    const borrowed = { ...legitimate,source: { ...legitimate.source,excerpt: job.captureTurns![0].text } };
    const finished = repository.finishJob({ id: job.id,state: "completed",usage,
      candidates: [foreign,spoofed,borrowed,legitimate].map(value => ({ entry: value })) });
    assert.equal(finished.savedCount,1);
    assert.equal(repository.listEntries().items[0].source.eventId,"source-second");
    assert.equal(repository.listEntries().items[0].text,"用户的电视已安装播放器。");
  });
});

test("遗忘非首轮来源清空整个缓冲批次，迟到结果只保留计量且来源不会重学",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    repository.enqueueJob(input(repository,"keep-source","不属于被忘记资料的同批原文。"));
    const lastInput = input(repository,"forget-source","需要彻底清理的特有原文。");
    const batch = repository.enqueueJob(lastInput)!;
    const saved = repository.saveEntry(entry(batch,1));
    t.mock.timers.tick(MEMORY_CAPTURE_QUIET_MS);
    const running = repository.claimJob()!;
    repository.forgetEntry(saved.id,1);
    const cleared = repository.listJobs().items[0];
    assert.equal(cleared.text,""); assert.equal(cleared.source.excerpt,"");
    assert.deepEqual(cleared.captureTurns,[]);
    assert.doesNotMatch(JSON.stringify(cleared),/同批原文|特有原文/);
    assert.equal(repository.finishJob({ id: running.id,state: "completed",candidates: [{ entry: entry(running,1) }],usage }).state,"discarded");
    assert.equal(repository.getStats().usage.budgetUsedTokens,13);
    const replay = { ...lastInput,dedupeKey: "attempt-to-relearn",policyRevision: repository.getSettings().revision };
    assert.equal(repository.enqueueJob(replay),null);
    assert.equal(repository.listEntries().total,0);
  });
});

test("同窗口拒记清理待整理原文，保留其他窗口与正式记忆且重复 ACK 不重学",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    const firstInput = input(repository,"cancel-first","这段资料随后会被用户拒绝记录。");
    const first = repository.enqueueJob(firstInput)!;
    repository.enqueueJob(input(repository,"cancel-second","这段也是同窗口的输入。"));
    const other = repository.enqueueJob(input(repository,"other-window",undefined,{ captureKey: "other-window" }))!;
    const saved = repository.saveEntry(entry(other));
    repository.discardCaptureJobs(first.captureKey!);
    const cancelled = repository.listJobs().items.find(job => job.id === first.id)!;
    assert.equal(cancelled.state,"discarded");
    assert.equal(cancelled.errorCode,"memory_capture_cancelled");
    assert.equal(cancelled.text,""); assert.equal(cancelled.source.excerpt,"");
    assert.deepEqual(cancelled.captureTurns,[]);
    assert.equal(repository.enqueueJob(firstInput)?.id,first.id);
    assert.equal(repository.listJobs({ state: "pending" }).total,1);
    assert.ok(repository.getEntry(saved.id));
    repository.recoverJobs();
    t.mock.timers.tick(MEMORY_CAPTURE_QUIET_MS);
    assert.equal(repository.claimJob()?.id,other.id);
  });
});

test("在途窗口拒记不释放未知预算，迟到结果不落库但仍计入真实用量",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    repository.enqueueJob(input(repository,"cancel-running",undefined,{ readyAt: new Date().toISOString() }));
    const running = repository.claimJob()!;
    assert.equal(repository.getStats().usage.budgetUsedTokens,100);
    repository.discardCaptureJobs(running.captureKey!);
    assert.equal(repository.listJobs().items[0].state,"running");
    assert.equal(repository.getStats().usage.budgetUsedTokens,100);
    assert.equal(repository.finishJob({ id: running.id,state: "completed",usage,candidates: [{ entry: entry(running) }] }).state,"discarded");
    assert.equal(repository.getStats().usage.budgetUsedTokens,13);
    assert.equal(repository.listEntries().total,0);
  });
});

test("同范围完全重复正文只保存一次，明确目标的版本更新仍可执行",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    repository.enqueueJob(input(repository,"duplicate-first"));
    repository.enqueueJob(input(repository,"duplicate-second"));
    t.mock.timers.tick(MEMORY_CAPTURE_QUIET_MS);
    const job = repository.claimJob()!;
    const normalized = "用户通常使用简体中文交流。";
    const finished = repository.finishJob({ id: job.id,state: "completed",usage,
      candidates: [0,1].map(index => ({ entry: entry(job,index,normalized) })) });
    assert.equal(finished.savedCount,1); assert.equal(repository.listEntries().total,1);
    const saved = repository.listEntries().items[0];
    repository.enqueueJob(input(repository,"duplicate-later",undefined,{ readyAt: new Date().toISOString() }));
    const later = repository.claimJob()!;
    assert.equal(repository.finishJob({ id: later.id,state: "completed",usage,candidates: [{ entry: entry(later,0,normalized) }] }).savedCount,0);
    repository.enqueueJob(input(repository,"explicit-update",undefined,{ readyAt: new Date().toISOString() }));
    const update = repository.claimJob()!;
    assert.equal(repository.finishJob({ id: update.id,state: "completed",usage,
      candidates: [{ entry: entry(update,0,normalized),targetId: saved.id,expectedVersion: saved.version }] }).savedCount,1);
    assert.equal(repository.getEntry(saved.id)?.version,2);
  });
});

test("队列满时仍可给已有未满批次追加，新增批次继续受 200 项上限约束",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    for (let i=0; i<200; i++) assert.ok(repository.enqueueJob(input(repository,`capacity-${i}`,undefined,{ captureKey: `buffer-${i}` })));
    assert.equal(repository.enqueueJob(input(repository,"cannot-add",undefined,{ captureKey: "new-buffer" })),null);
    const merged = repository.enqueueJob(input(repository,"can-merge",undefined,{ captureKey: "buffer-0" }));
    assert.equal(merged?.captureTurns?.length,2);
    assert.equal(repository.listJobs({ state: "pending" }).total,200);
    const settings = repository.getSettings(); repository.updateSettings({ mode: "off" },settings.revision);
    assert.equal(repository.listJobs({ state: "pending" }).total,0);
    repository.recoverJobs();
    assert.equal(repository.claimJob(),null);
  });
});

test("月预算为0时不限制领取，未知保留额度与真实消耗仍累计计量",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    const current = repository.getSettings();
    repository.updateSettings({ monthlyTokenBudget: 0 },current.revision);
    repository.enqueueJob(input(repository,"unlimited-unknown",undefined,{ readyAt: new Date().toISOString() }));
    const first = repository.claimJob()!;
    assert.ok(first);
    repository.finishJob({ id: first.id,state: "failed",usage: { inputTokens: null,outputTokens: null,cachedInputTokens: null } });
    assert.equal(repository.getStats().usage.budgetUsedTokens,100);
    repository.enqueueJob(input(repository,"unlimited-measured",undefined,{ readyAt: new Date().toISOString() }));
    const second = repository.claimJob()!;
    assert.ok(second);
    repository.finishJob({ id: second.id,state: "completed",usage: { inputTokens: 150,outputTokens: 30,cachedInputTokens: 0 } });
    const stats = repository.getStats();
    assert.equal(stats.monthlyTokenBudget,0); assert.equal(stats.usage.budgetUsedTokens,280);
    assert.equal(stats.usage.inputTokens,150); assert.equal(stats.usage.outputTokens,30);
    assert.equal(stats.usage.unknownJobs,1); assert.equal(stats.usage.measuredJobs,1);
    repository.enqueueJob(input(repository,"unlimited-next",undefined,{ readyAt: new Date().toISOString() }));
    assert.ok(repository.claimJob());
    assert.equal(repository.getStats().usage.budgetUsedTokens,380);
  });
});

test("正数月预算仍阻止超额批次，未领取任务不提前计入用量",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  fixture(repository => {
    const current = repository.getSettings();
    repository.updateSettings({ monthlyTokenBudget: 150 },current.revision);
    repository.enqueueJob(input(repository,"limited-first",undefined,{ readyAt: new Date().toISOString() }));
    const first = repository.claimJob()!;
    repository.finishJob({ id: first.id,state: "failed",usage: { inputTokens: null,outputTokens: null,cachedInputTokens: null } });
    const pending = repository.enqueueJob(input(repository,"limited-second",undefined,{ readyAt: new Date().toISOString() }))!;
    assert.equal(repository.claimJob(),null);
    assert.equal(repository.listJobs({ state: "pending" }).items[0].id,pending.id);
    assert.equal(repository.getStats().usage.budgetUsedTokens,100);
  });
});

test("v4迁移保留历史任务幂等，缓冲窗口在重开恢复后仍按原时间领取",t => {
  t.mock.timers.enable({ apis: ["Date"],now: started });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"rcoding-memory-capture-migration-"));
  const databasePath = path.join(directory,"memory.sqlite");
  let repository = new GatewayMemoryRepository(databasePath);
  try {
    const initial = repository.getSettings();
    repository.updateSettings({ mode: "automatic",providerId: "curator",model: "synthetic" },initial.revision);
    const legacyInput = input(repository,"old-single");
    delete legacyInput.captureKey; delete legacyInput.captureTurns; delete legacyInput.readyAt;
    const legacy = repository.enqueueJob(legacyInput)!;
    repository.claimJob(); repository.finishJob({ id: legacy.id,state: "completed",usage });
    repository.close();
    const db = new DatabaseSync(databasePath);
    db.exec("DROP TABLE job_sources; PRAGMA user_version=4"); db.close();
    repository = new GatewayMemoryRepository(databasePath);
    assert.equal(repository.enqueueJob(legacyInput)?.id,legacy.id);
    repository.enqueueJob(input(repository,"restart-first"));
    const secondInput = input(repository,"restart-second","我的设备已经安装播放器。");
    const batch = repository.enqueueJob(secondInput)!;
    repository.close(); repository = new GatewayMemoryRepository(databasePath);
    repository.recoverJobs();
    assert.equal(repository.enqueueJob(secondInput)?.id,batch.id);
    assert.equal(repository.claimJob(),null);
    t.mock.timers.tick(MEMORY_CAPTURE_QUIET_MS);
    assert.equal(repository.claimJob()?.id,batch.id);
    assert.equal(repository.getStats().usage.budgetUsedTokens,113);
  } finally { repository.close(); fs.rmSync(directory,{ recursive: true,force: true }); }
});
