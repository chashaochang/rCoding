import {
  boundCodexRequestTimeoutMs,
  CodexAppServerTransientError,
} from "./codex-app-server-client.js";

export class SessionStartupOperation {
  readonly controller = new AbortController();
  readonly finished: Promise<void>;
  cancellationRequested = false;
  stage: "preparing" | "starting-turn" = "preparing";
  private readonly timer: NodeJS.Timeout;
  private resolveFinished!: () => void;

  constructor(timeoutMs: number) {
    this.finished = new Promise((resolve) => { this.resolveFinished = resolve; });
    this.timer = setTimeout(() => {
      this.controller.abort(new CodexAppServerTransientError(
        "timeout", "会话启动超时，请重试",
      ));
    }, boundCodexRequestTimeoutMs(timeoutMs));
    this.timer.unref();
  }

  assertActive(): void {
    if (this.controller.signal.aborted) throw this.controller.signal.reason;
  }

  cancel(): void {
    this.cancellationRequested = true;
    // turn/start 已发送时不能宣称未执行，必须等轮次确认后再中断。
    if (this.stage === "preparing") {
      this.controller.abort(new CodexAppServerTransientError(
        "cancelled", "会话启动已取消",
      ));
    }
  }

  beginTurn(): void {
    this.assertActive();
    this.stage = "starting-turn";
    clearTimeout(this.timer);
  }

  async wait<T>(work: Promise<T>): Promise<T> {
    const signal = this.controller.signal;
    return await new Promise<T>((resolve, reject) => {
      const abort = () => {
        signal.removeEventListener("abort", abort);
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
      work.then(
        (value) => { signal.removeEventListener("abort", abort); resolve(value); },
        (error) => { signal.removeEventListener("abort", abort); reject(error); },
      );
      if (signal.aborted) abort();
    });
  }

  finish(): void {
    clearTimeout(this.timer);
    this.resolveFinished();
  }
}
