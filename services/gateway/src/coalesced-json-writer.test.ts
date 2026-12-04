import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { CoalescedJsonWriter } from "./coalesced-json-writer.js";

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
} {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("CoalescedJsonWriter 将同一轮 100 次更新合并为最新快照", async () => {
  const payloads: string[] = [];
  const writer = new CoalescedJsonWriter<{ revision: number }>({
    filePath: "/tmp/rcoding-coalesced.json",
    serialize: JSON.stringify,
    dependencies: {
      mkdir: async () => undefined,
      writeFile: async (_filePath, payload) => {
        payloads.push(payload);
      },
      rename: async () => undefined,
    },
  });

  for (let revision = 1; revision <= 100; revision += 1) {
    writer.enqueue({ revision });
  }
  await writer.flush();

  assert.equal(payloads.length, 1);
  assert.deepEqual(JSON.parse(payloads[0] ?? "{}"), { revision: 100 });
});

test("CoalescedJsonWriter 在写入进行中只保留一个最新待写快照", async () => {
  const firstWriteStarted = deferred();
  const releaseFirstWrite = deferred();
  const payloads: string[] = [];
  let writeCount = 0;
  const writer = new CoalescedJsonWriter<{ revision: number }>({
    filePath: "/tmp/rcoding-coalesced-inflight.json",
    serialize: JSON.stringify,
    dependencies: {
      mkdir: async () => undefined,
      writeFile: async (_filePath, payload) => {
        writeCount += 1;
        payloads.push(payload);
        if (writeCount === 1) {
          firstWriteStarted.resolve();
          await releaseFirstWrite.promise;
        }
      },
      rename: async () => undefined,
    },
  });

  writer.enqueue({ revision: 1 });
  await firstWriteStarted.promise;
  for (let revision = 2; revision <= 100; revision += 1) {
    writer.enqueue({ revision });
  }
  releaseFirstWrite.resolve();
  await writer.flush();

  assert.equal(payloads.length, 2);
  assert.deepEqual(payloads.map((payload) => JSON.parse(payload).revision), [1, 100]);
});

test("CoalescedJsonWriter 写失败时保留最新快照并允许下次 flush 重试", async () => {
  const errors: unknown[] = [];
  const payloads: string[] = [];
  let attempt = 0;
  const writer = new CoalescedJsonWriter<{ revision: number }>({
    filePath: "/tmp/rcoding-coalesced-retry.json",
    serialize: JSON.stringify,
    onError: (error) => errors.push(error),
    dependencies: {
      mkdir: async () => undefined,
      writeFile: async (_filePath, payload) => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error("disk unavailable");
        }
        payloads.push(payload);
      },
      rename: async () => undefined,
    },
  });

  writer.enqueue({ revision: 42 });
  await assert.rejects(writer.flush(), /disk unavailable/);
  await writer.flush();

  assert.equal(errors.length, 1);
  assert.equal(attempt, 2);
  assert.deepEqual(JSON.parse(payloads[0] ?? "{}"), { revision: 42 });
});

test("CoalescedJsonWriter 在原子 rename 前保持正式文件完整", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-coalesced-atomic-"));
  const filePath = path.join(tempDir, "sessions.json");
  const renameStarted = deferred();
  const releaseRename = deferred();
  let temporaryPath = "";
  try {
    await fs.writeFile(filePath, JSON.stringify({ revision: 1 }), "utf8");
    const writer = new CoalescedJsonWriter<{ revision: number }>({
      filePath,
      serialize: JSON.stringify,
      dependencies: {
        rename: async (sourcePath, targetPath) => {
          temporaryPath = sourcePath;
          renameStarted.resolve();
          await releaseRename.promise;
          await fs.rename(sourcePath, targetPath);
        },
      },
    });

    writer.enqueue({ revision: 2 });
    await renameStarted.promise;
    assert.deepEqual(JSON.parse(await fs.readFile(filePath, "utf8")), { revision: 1 });
    assert.deepEqual(JSON.parse(await fs.readFile(temporaryPath, "utf8")), { revision: 2 });

    releaseRename.resolve();
    await writer.flush();
    assert.deepEqual(JSON.parse(await fs.readFile(filePath, "utf8")), { revision: 2 });
    await assert.rejects(fs.stat(temporaryPath), { code: "ENOENT" });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("CoalescedJsonWriter close 等待最终快照并拒绝后续更新", async () => {
  const payloads: string[] = [];
  const writer = new CoalescedJsonWriter<{ revision: number }>({
    filePath: "/tmp/rcoding-coalesced-close.json",
    serialize: JSON.stringify,
    dependencies: {
      mkdir: async () => undefined,
      writeFile: async (_filePath, payload) => {
        payloads.push(payload);
      },
      rename: async () => undefined,
    },
  });

  writer.enqueue({ revision: 7 });
  await writer.close();

  assert.equal(payloads.length, 1);
  assert.throws(() => writer.enqueue({ revision: 8 }), /writer is closed/);
});
