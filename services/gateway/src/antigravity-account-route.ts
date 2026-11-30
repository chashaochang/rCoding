import type { AntigravityAccountStatus, AntigravityPendingLogin } from "./antigravity-account-service.js";
import { AntigravityError } from "./antigravity-acp-process.js";

interface AntigravityAccountHandler {
  getStatus(forceRefresh?: boolean): Promise<AntigravityAccountStatus>;
  startLogin(): Promise<AntigravityPendingLogin>;
  submitLoginCode(
    loginId: string,
    code: string,
    accountLabel?: string,
  ): Promise<{ ok: true; loggedIn: true; accountLabel?: string }>;
  setAccountLabel?(label: string): string | undefined;
  cancelLogin(loginId?: string): Promise<void>;
  logout(): Promise<void>;
}

const ANTIGRAVITY_ACCOUNT_ERRORS: Array<{
  pattern: RegExp;
  statusCode: number;
  error: string;
  message: string;
}> = [
  {
    pattern: /antigravity_provider_disabled/,
    statusCode: 409,
    error: "antigravity_provider_disabled",
    message: "Antigravity CLI 未启用，请先启用并保存配置后再试。",
  },
  {
    pattern: /antigravity_runtime_busy/,
    statusCode: 409,
    error: "antigravity_runtime_busy",
    message: "Antigravity CLI 正在执行任务，请结束当前任务后再修改登录状态。",
  },
  {
    pattern: /antigravity_not_installed/,
    statusCode: 503,
    error: "antigravity_not_installed",
    message: "未安装 Antigravity CLI，请先在 Provider 页面安装后重试。",
  },
  {
    pattern: /antigravity_login_session_expired/,
    statusCode: 409,
    error: "antigravity_login_session_expired",
    message: "登录授权会话已失效或超时，请重新发起授权。",
  },
  {
    pattern: /antigravity_login_submitting/,
    statusCode: 409,
    error: "antigravity_login_submitting",
    message: "正在验证授权码，请稍候。",
  },
  {
    pattern: /antigravity_login_code_invalid/,
    statusCode: 400,
    error: "antigravity_login_code_invalid",
    message: "授权码无效或已过期，请重新获取授权链接后再试。",
  },
  {
    pattern: /antigravity_account_label_invalid/,
    statusCode: 400,
    error: "antigravity_account_label_invalid",
    message: "账号备注需为单行文本且不超过 64 个字符。",
  },
  {
    pattern: /antigravity_login_start_timeout|antigravity_login_submit_timeout/,
    statusCode: 504,
    error: "antigravity_account_timeout",
    message: "Antigravity 授权操作超时，请稍后重试。",
  },
  {
    pattern: /antigravity_login_start_failed|antigravity_login_failed/,
    statusCode: 502,
    error: "antigravity_login_failed",
    message: "Antigravity 授权失败，请重试。",
  },
];

function mapAntigravityAccountError(error: unknown): { statusCode: number; body: Record<string, unknown> } {
  if (error instanceof AntigravityError) {
    const statusCode = error.code === "missing"
      ? 503
      : error.code === "busy"
        ? 409
        : error.code === "timeout"
          ? 504
          : 502;
    return { statusCode, body: { error: `antigravity_${error.code}`, message: error.message } };
  }
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  for (const entry of ANTIGRAVITY_ACCOUNT_ERRORS) {
    if (entry.pattern.test(text)) {
      return { statusCode: entry.statusCode, body: { error: entry.error, message: entry.message } };
    }
  }
  return {
    statusCode: 502,
    body: { error: "antigravity_account_unavailable", message: "Antigravity 账号服务暂不可用，请稍后重试。" },
  };
}

export async function handleAntigravityAccountRoute(
  input: {
    method: string;
    pathname: string;
    searchParams?: URLSearchParams;
    readBody?: () => Promise<unknown>;
  },
  dependencies: {
    getProvider: (id: string) => { type: string; enabled?: boolean } | undefined;
    accountService: AntigravityAccountHandler;
  },
): Promise<{ statusCode: number; body: Record<string, unknown> } | undefined> {
  const match = input.pathname.match(/^\/providers\/([^/]+)\/antigravity-account(?:\/(login|submit|cancel|logout|label))?$/);
  if (!match) return undefined;

  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return { statusCode: 404, body: { error: "provider_not_found" } };
  }
  const provider = dependencies.getProvider(id);
  if (!provider) return { statusCode: 404, body: { error: "provider_not_found" } };
  if (provider.type !== "antigravity") {
    return {
      statusCode: 400,
      body: { error: "antigravity_provider_required", message: "此操作仅用于 Antigravity CLI。" },
    };
  }

  const action = match[2];
  try {
    if (provider.enabled === false) {
      throw new Error("antigravity_provider_disabled");
    }
    if (input.method === "GET" && !action) {
      const forceRefresh = input.searchParams?.get("refresh") === "1"
        || input.searchParams?.get("refresh") === "true";
      const status = await dependencies.accountService.getStatus(forceRefresh);
      return { statusCode: 200, body: status as unknown as Record<string, unknown> };
    }
    if (input.method !== "POST" || !action) {
      return { statusCode: 405, body: { error: "method_not_allowed" } };
    }

    if (action === "login") {
      const login = await dependencies.accountService.startLogin();
      return { statusCode: 200, body: login as unknown as Record<string, unknown> };
    }
    if (action === "submit") {
      const body = await input.readBody?.() as { loginId?: unknown; code?: unknown; accountLabel?: unknown } | undefined;
      const loginId = typeof body?.loginId === "string" ? body.loginId.trim() : "";
      const code = typeof body?.code === "string" ? body.code.trim() : "";
      const accountLabel = typeof body?.accountLabel === "string" ? body.accountLabel : undefined;
      if (!loginId || loginId.length > 128) {
        return {
          statusCode: 400,
          body: { error: "invalid_login_id", message: "登录授权会话无效，请重新发起授权。" },
        };
      }
      if (!code || code.length > 4096 || /[\r\n]/.test(code)) {
        return {
          statusCode: 400,
          body: { error: "antigravity_login_code_invalid", message: "请粘贴完整的授权码或授权落地页链接。" },
        };
      }
      const result = await dependencies.accountService.submitLoginCode(loginId, code, accountLabel);
      return { statusCode: 200, body: result };
    }
    if (action === "label") {
      const body = await input.readBody?.() as { accountLabel?: unknown } | undefined;
      const raw = typeof body?.accountLabel === "string" ? body.accountLabel : "";
      const saved = dependencies.accountService.setAccountLabel?.(raw);
      return { statusCode: 200, body: { ok: true, ...(saved ? { accountLabel: saved } : {}) } };
    }
    if (action === "cancel") {
      const body = await input.readBody?.() as { loginId?: unknown } | undefined;
      const loginId = typeof body?.loginId === "string" && body.loginId.trim().length <= 128
        ? body.loginId.trim()
        : undefined;
      await dependencies.accountService.cancelLogin(loginId);
      return { statusCode: 200, body: { ok: true } };
    }
    await dependencies.accountService.logout();
    return { statusCode: 200, body: { ok: true } };
  } catch (error) {
    return mapAntigravityAccountError(error);
  }
}
