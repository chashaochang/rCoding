import assert from "node:assert/strict";
import test from "node:test";
import type { RemoteSession } from "./session.js";
import {
  SessionImportJobCapacityError,
  SessionImportJobService,
} from "./session-import-job.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function importedSession(id: string): RemoteSession {
  return {
    id,
    provider: "codex",
    providerSessionId: `provider-${id}`,
    title: "已导入会话",
    workspacePath: "/data/project",
    status: "completed",
    command: "codex app-server",
    args: ["history/import"],
    prompt: "导入",
    createdAt: "2026-09-01T00:00:00.000Z",
    lastUpdatedAt: "2026-09-01T00:00:01.000Z",
  };
}

test("导入任务报告单调进度并在完成后返回会话", async () => {
  const release = deferred<void>();
  const service = new SessionImportJobService(async (input) => {
    await input.onProgress({
      archivePath: "/tmp/thread.jsonl",
      bytesRead: 512,
      totalBytes: 1024,
      parsedLineCount: 8,
      persistedEventCount: 4,
      stage: "reading",
    });
    await input.onProgress({
      archivePath: "/tmp/thread.jsonl",
      bytesRead: 512,
      totalBytes: 1024,
      parsedLineCount: 8,
      persistedEventCount: 6,
      stage: "persisting",
    });
    await release.promise;
    return importedSession("session-1");
  });

  const created = service.create({
    threadId: "thread-1",
    provider: "codex",
  });
  await new Promise((resolve) => setImmediate(resolve));
  const running = service.get(created.id);

  assert.equal(running?.status, "persisting");
  assert.equal(running?.progress, 50);
  assert.equal(running?.parsedLineCount, 8);
  assert.equal(running?.persistedEventCount, 6);

  release.resolve();
  await service.waitForIdle();
  const completed = service.get(created.id);
  assert.equal(completed?.status, "completed");
  assert.equal(completed?.progress, 100);
  assert.equal(completed?.session?.id, "session-1");
});

test("相同 provider 与 thread 的重复导入复用同一任务", async () => {
  const release = deferred<void>();
  let executeCount = 0;
  const service = new SessionImportJobService(async () => {
    executeCount += 1;
    await release.promise;
    return importedSession("session-shared");
  });

  const first = service.create({ threadId: "shared", provider: "codex" });
  const second = service.create({ threadId: "shared", provider: "codex" });

  assert.equal(second.id, first.id);
  release.resolve();
  await service.waitForIdle();
  assert.equal(executeCount, 1);
});

test("导入任务限制并发和任务总量", async () => {
  const firstRelease = deferred<void>();
  let active = 0;
  let maxActive = 0;
  const service = new SessionImportJobService(
    async (input) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (input.threadId === "thread-1") {
        await firstRelease.promise;
      }
      active -= 1;
      return importedSession(`session-${input.threadId}`);
    },
    { maxConcurrent: 1, maxJobs: 2 },
  );

  service.create({ threadId: "thread-1", provider: "codex" });
  const queued = service.create({ threadId: "thread-2", provider: "codex" });
  assert.throws(
    () => service.create({ threadId: "thread-3", provider: "codex" }),
    SessionImportJobCapacityError,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(service.get(queued.id)?.status, "queued");

  firstRelease.resolve();
  await service.waitForIdle();
  assert.equal(maxActive, 1);
});

test("失败任务保留有限错误信息且允许重新创建", async () => {
  let executeCount = 0;
  const service = new SessionImportJobService(async () => {
    executeCount += 1;
    throw new Error(`读取失败 ${"x".repeat(1000)}`);
  });

  const failed = service.create({ threadId: "failed", provider: "codex" });
  await service.waitForIdle();
  const snapshot = service.get(failed.id);
  assert.equal(snapshot?.status, "failed");
  assert.match(snapshot?.error ?? "", /读取失败/);
  assert.ok((snapshot?.error.length ?? 0) <= 500);

  const retried = service.create({ threadId: "failed", provider: "codex" });
  assert.notEqual(retried.id, failed.id);
  await service.waitForIdle();
  assert.equal(executeCount, 2);
});

test("完成任务超过 TTL 后清理并解除 thread 合并", async () => {
  let nowMs = 1_000;
  const service = new SessionImportJobService(
    async () => importedSession("session-ttl"),
    { terminalTtlMs: 100, now: () => nowMs },
  );
  const first = service.create({ threadId: "ttl", provider: "codex" });
  await service.waitForIdle();

  nowMs += 101;
  assert.equal(service.get(first.id), undefined);
  const second = service.create({ threadId: "ttl", provider: "codex" });
  assert.notEqual(second.id, first.id);
  await service.waitForIdle();
});
