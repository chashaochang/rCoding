import { randomUUID } from "node:crypto";

/** 权限只约束模型工具调用，不是操作系统沙箱；超时及未知配置均不放行。 */
export class PiAgentPermissions {
  private readonly pending = new Map<string, (approved: boolean) => void>();
  constructor(private readonly timeoutMs = 120_000) {}

  async request(signal: AbortSignal, notify: (id: string) => void): Promise<boolean> {
    if (signal.aborted || this.pending.size >= 64) return false;
    return new Promise<boolean>((resolve) => {
      const id = randomUUID();
      const finish = (approved: boolean) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        resolve(approved);
      };
      const abort = () => finish(false);
      const timer = setTimeout(abort, this.timeoutMs);
      this.pending.set(id, finish);
      signal.addEventListener("abort", abort, { once: true });
      try { notify(id); } catch { finish(false); }
    });
  }

  resolve(id: string, approved: boolean): boolean {
    const finish = this.pending.get(id);
    if (!finish) return false;
    finish(approved);
    return true;
  }
}
