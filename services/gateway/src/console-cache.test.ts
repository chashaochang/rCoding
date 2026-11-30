import assert from "node:assert/strict";
import test from "node:test";
import { ConsoleTtlCache } from "./console-cache.js";

test("ConsoleTtlCache 在 TTL 内复用缓存", async () => {
  const cache = new ConsoleTtlCache<number>(1_000);
  let calls = 0;
  const load = async () => {
    calls += 1;
    return calls;
  };

  assert.equal(await cache.get(new Date("2026-06-30T00:00:00.000Z"), load), 1);
  assert.equal(await cache.get(new Date("2026-06-30T00:00:00.500Z"), load), 1);
  assert.equal(calls, 1);
});

test("ConsoleTtlCache 超过 TTL 后刷新", async () => {
  const cache = new ConsoleTtlCache<number>(1_000);
  let calls = 0;
  const load = async () => {
    calls += 1;
    return calls;
  };

  assert.equal(await cache.get(new Date("2026-06-30T00:00:00.000Z"), load), 1);
  assert.equal(await cache.get(new Date("2026-06-30T00:00:02.000Z"), load), 2);
  assert.equal(calls, 2);
});

test("ConsoleTtlCache 刷新失败时保留上次可用值", async () => {
  const cache = new ConsoleTtlCache<number>(1_000);
  assert.equal(await cache.get(new Date("2026-06-30T00:00:00.000Z"), async () => 10), 10);
  assert.equal(
    await cache.get(new Date("2026-06-30T00:00:02.000Z"), async () => {
      throw new Error("refresh failed");
    }),
    10,
  );
});

test("ConsoleTtlCache 合并并发冷请求", async () => {
  const cache = new ConsoleTtlCache<number>(1_000);
  let calls = 0;
  let release: (() => void) | undefined;
  const blocker = new Promise<void>((resolve) => {
    release = resolve;
  });
  const load = async () => {
    calls += 1;
    await blocker;
    return 42;
  };
  const now = new Date("2026-06-30T00:00:00.000Z");

  const first = cache.get(now, load);
  const second = cache.get(now, load);
  release?.();

  assert.deepEqual(await Promise.all([first, second]), [42, 42]);
  assert.equal(calls, 1);
});

test("ConsoleTtlCache 清理后不会让旧并发结果覆盖新值", async () => {
  const cache = new ConsoleTtlCache<number>(1_000);
  let release: (() => void) | undefined;
  const blocker = new Promise<void>((resolve) => {
    release = resolve;
  });
  const now = new Date("2026-06-30T00:00:00.000Z");
  const stale = cache.get(now, async () => {
    await blocker;
    return 1;
  });

  cache.clear();
  assert.equal(await cache.get(now, async () => 2), 2);
  release?.();
  assert.equal(await stale, 1);
  assert.equal(await cache.get(now, async () => 3), 2);
});
