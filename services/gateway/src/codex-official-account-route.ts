import { CodexAppServerTransientError } from "./codex-app-server-client.js";

interface AccountRuntime {
  assertCanChangeProvider(providerId: string): void;
  assertCanManageOfficialAccount?(providerId: string, action: "login" | "logout"): void;
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
}

const OFFICIAL_CODEX_ERRORS: Array<{
  pattern: RegExp;
  statusCode: number;
  error: string;
  message: string;
}> = [
  {
    pattern: /session_provider_config_disabled/,
    statusCode: 409,
    error: "codex_provider_disabled",
    message: "官方 Codex 未启用，请先启用并保存配置后再试。",
  },
  {
    pattern: /runtime_busy|runtime_changing/,
    statusCode: 409,
    error: "codex_provider_runtime_busy",
    message: "官方 Codex 正在使用，请结束当前任务后再修改登录状态。",
  },
  {
    pattern: /codex_not_installed/,
    statusCode: 503,
    error: "codex_not_installed",
    message: "未安装 Codex 运行时，请先在 Provider 页面安装后重试。",
  },
  {
    pattern: /codex_provider_runtime_capacity/,
    statusCode: 503,
    error: "codex_provider_runtime_capacity",
    message: "运行中的 Codex 实例已达上限，请结束空闲会话后重试。",
  },
  {
    pattern: /codex_provider_port_in_use/,
    statusCode: 502,
    error: "codex_provider_port_in_use",
    message: "官方 Codex 运行端口被占用，请检查端口冲突后重试。",
  },
  {
    pattern: /official_codex_login_response_invalid/,
    statusCode: 502,
    error: "official_codex_login_response_invalid",
    message: "官方登录返回了无效的授权信息，请重试。",
  },
];

function mapOfficialCodexAccountError(error: unknown): { statusCode: number; body: Record<string, unknown> } {
  if (error instanceof CodexAppServerTransientError && error.kind === "timeout") {
    return {
      statusCode: 504,
      body: { error: "official_codex_account_timeout", message: "官方 Codex 服务响应超时，请稍后重试。" },
    };
  }
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  for (const entry of OFFICIAL_CODEX_ERRORS) {
    if (entry.pattern.test(text)) {
      return { statusCode: entry.statusCode, body: { error: entry.error, message: entry.message } };
    }
  }
  if (/超时|timeout/i.test(text)) {
    return {
      statusCode: 504,
      body: { error: "official_codex_account_timeout", message: "官方 Codex 服务响应超时，请稍后重试。" },
    };
  }
  return {
    statusCode: 502,
    body: { error: "official_codex_account_unavailable", message: "官方登录暂不可用，请稍后重试。" },
  };
}

export async function handleOfficialCodexAccountRoute(input: {
  method: string; pathname: string; readBody?: () => Promise<unknown>;
}, dependencies: {
  getProvider: (id: string) => { type: string; enabled?: boolean } | undefined;
  runtime: AccountRuntime;
}): Promise<{ statusCode: number; body: Record<string, unknown> } | undefined> {
  const match = input.pathname.match(/^\/providers\/([^/]+)\/codex-account(?:\/(login|cancel|logout))?$/);
  if (!match) return undefined;
  const id = match[1];
  const provider = dependencies.getProvider(id);
  if (!provider) return { statusCode: 404, body: { error: "provider_not_found" } };
  if (provider.type !== "codex") return { statusCode: 400, body: { error: "official_codex_provider_required", message: "此操作仅用于官方 Codex。" } };
  const action = match[2];
  try {
    if (provider.enabled === false) throw new Error("session_provider_config_disabled");
    if (input.method === "GET" && !action) {
      const response = await dependencies.runtime.request("account/read", { providerConfigId: id, refreshToken: false }) as {
        account?: { type?: string; email?: string; planType?: string } | null;
      };
      // 只返回登录状态，不能把未来协议新增的 token 等字段透传到客户端。
      return { statusCode: 200, body: { loggedIn: Boolean(response.account), accountType: response.account?.type,
        email: response.account?.email, planType: response.account?.planType } };
    }
    if (input.method !== "POST" || !action) return { statusCode: 405, body: { error: "method_not_allowed" } };
    if (action === "login") {
      (dependencies.runtime.assertCanManageOfficialAccount ?? dependencies.runtime.assertCanChangeProvider)
        .call(dependencies.runtime, id, "login");
      const response = await dependencies.runtime.request("account/login/start", { providerConfigId: id, type: "chatgptDeviceCode" }) as {
        type: string; loginId: string; verificationUrl: string; userCode: string;
      };
      const url = new URL(response.verificationUrl);
      if (response.type !== "chatgptDeviceCode" || url.protocol !== "https:" || url.hostname !== "auth.openai.com"
        || !response.loginId || !response.userCode) throw new Error("official_codex_login_response_invalid");
      return { statusCode: 200, body: { loginId: response.loginId, verificationUrl: response.verificationUrl, userCode: response.userCode } };
    }
    if (action === "cancel") {
      const body = await input.readBody?.() as { loginId?: unknown } | undefined;
      if (typeof body?.loginId !== "string" || !body.loginId.trim() || body.loginId.length > 128) {
        return { statusCode: 400, body: { error: "invalid_login_id", message: "登录授权信息已失效。" } };
      }
      await dependencies.runtime.request("account/login/cancel", { providerConfigId: id, loginId: body.loginId });
    } else {
      (dependencies.runtime.assertCanManageOfficialAccount ?? dependencies.runtime.assertCanChangeProvider)
        .call(dependencies.runtime, id, "logout");
      await dependencies.runtime.request("account/logout", { providerConfigId: id });
    }
    return { statusCode: 200, body: { ok: true } };
  } catch (error) {
    return mapOfficialCodexAccountError(error);
  }
}
