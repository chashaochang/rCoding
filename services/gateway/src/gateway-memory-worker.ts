import { parentPort, workerData } from "node:worker_threads";

// 动态导入使旧 Node 的 SQLite 不可用时仅此模块失败，Gateway 可继续普通对话。
try {
  const { GatewayMemoryRepository } = await import("./gateway-memory-repository.js");
  const repository = new GatewayMemoryRepository(workerData.databasePath);
  parentPort!.on("message", ({ id, method, args }: { id: number; method: string; args: unknown[] }) => {
    try {
      const operation = (repository as unknown as Record<string, unknown>)[method];
      if (typeof operation !== "function" || method === "constructor" || method.startsWith("_")) throw new Error("memory_method_invalid");
      const result = operation.apply(repository, args);
      parentPort!.postMessage({ id, result });
    } catch (error) { parentPort!.postMessage({ id, error: error instanceof Error ? error.message : "memory_store_failed" }); }
  });
  parentPort!.postMessage({ ready: true });
} catch (error) {
  parentPort!.postMessage({ error: `memory_unavailable:${error instanceof Error ? error.message : "sqlite_failed"}` });
  parentPort!.close();
}
