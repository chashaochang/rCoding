export const CONSOLE_READY_TIMEOUT_MS = 12_000;
export const CONSOLE_READY_POLL_INTERVAL_MS = 100;

const CONSOLE_READY_EXPRESSION = (
  'document.documentElement.dataset.rcodexConsoleReady === "true"'
);

export class ConsoleReadinessError extends Error {
  constructor(message = "Console 页面资源未完整加载，请重试。", options = {}) {
    super(message, options);
    this.name = "ConsoleReadinessError";
    this.code = "console_not_ready";
  }
}

function defaultDelay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function waitForConsoleReady(webContents, options = {}) {
  const timeoutMs = Math.max(0, options.timeoutMs ?? CONSOLE_READY_TIMEOUT_MS);
  const pollIntervalMs = Math.max(
    1,
    options.pollIntervalMs ?? CONSOLE_READY_POLL_INTERVAL_MS,
  );
  const now = options.now || Date.now;
  const delay = options.delay || defaultDelay;
  const deadline = now() + timeoutMs;

  while (true) {
    if (!webContents || webContents.isDestroyed?.()) {
      throw new ConsoleReadinessError("Console 页面已关闭，请重新连接。");
    }
    try {
      if (await webContents.executeJavaScript(CONSOLE_READY_EXPRESSION)) {
        return true;
      }
    } catch (error) {
      throw new ConsoleReadinessError(undefined, { cause: error });
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await delay(Math.min(pollIntervalMs, remaining));
  }

  throw new ConsoleReadinessError();
}
