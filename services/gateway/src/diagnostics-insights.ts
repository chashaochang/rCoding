import type { ServerHealthSnapshot } from "./server-health.js";
import type { WebSocketClientSnapshot } from "./websocket-client-registry.js";

/** 资源沿用 Console 缓存；超时不能拖住认证状态等轻量诊断，也不造零值。 */
export async function buildDiagnosticsInsights(input: {
  loadServerHealth: () => Promise<ServerHealthSnapshot>;
  getClients: (now: Date) => WebSocketClientSnapshot;
  now?: Date;
  timeoutMs?: number;
}) {
  const now = input.now ?? new Date();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const health = await Promise.race([
      Promise.resolve().then(input.loadServerHealth).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), input.timeoutMs ?? 2_000);
      }),
    ]);
    return {
      serverHealth: health ? {
        sampledAt: health.sampledAt, cpu: health.cpu, memory: health.memory,
        disks: health.disks.slice(0, 32), runtime: health.runtime,
      } : null,
      clients: input.getClients(now),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
