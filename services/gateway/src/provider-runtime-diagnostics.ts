import {
  isProviderRuntimeEnabled,
  MAX_PROVIDER_CONFIGS,
  providerTypeRequiresApiKey,
  providerTypeToSessionProvider,
  type StoredProviderConfig,
} from "./provider-config.js";
import {
  providerCapabilitiesForType,
  type ProviderCapabilities,
} from "./provider-capabilities.js";
import type { SessionProvider } from "./session.js";


export type ProviderRuntimeDiagnosticStatus =
  | "ready"
  | "needs-config"
  | "on-demand"
  | "unknown";

export interface ProviderRuntimeDiagnostic {
  providerConfigId: string;
  type: StoredProviderConfig["type"];
  sessionProvider: SessionProvider;
  displayName: string;
  enabled: boolean;
  configured: boolean;
  status: ProviderRuntimeDiagnosticStatus;
  message?: string;
  capabilities: ProviderCapabilities;
}

function missingConfigurationLabels(provider: StoredProviderConfig): string[] {
  const missing: string[] = [];

  if (
    provider.type === "openai-compatible"
    && !provider.baseUrl.trim()
  ) {
    missing.push("服务地址");
  }

  if (providerTypeRequiresApiKey(provider.type) && !provider.apiKey?.trim()) {
    missing.push("API 密钥");
  }

  if (
    provider.type === "openai-compatible"
    && provider.models.length === 0
  ) {
    missing.push("模型");
  }

  if (provider.type === "claude-code" && !provider.command.trim()) {
    missing.push("启动命令");
  }

  if (provider.type === "pi-agent" && !provider.modelProvider.trim()) {
    missing.push("模型 Provider");
  }

  if (
    provider.type === "deepseek-harness"
    && !provider.baseUrl?.trim()
    && !provider.command.trim()
  ) {
    missing.push("服务地址或启动命令");
  }

  return missing;
}

function buildDiagnostic(provider: StoredProviderConfig): ProviderRuntimeDiagnostic {
  const missing = missingConfigurationLabels(provider);
  const configured = missing.length === 0;
  const enabled = isProviderRuntimeEnabled(provider);

  let status: ProviderRuntimeDiagnosticStatus;
  let message: string | undefined;
  if (!configured) {
    status = "needs-config";
    message = `请补充${missing.join("、")}`;
  } else if (!enabled) {
    status = "unknown";
    message = "Provider 未启用";
  } else if (provider.type === "codex") {
    // 无联网诊断只能确认配置形态；是否登录必须从该官方实例读取，不能猜为就绪。
    status = "unknown";
  } else if (provider.type === "pi-agent") {
    // PI Agent 只在首次真实会话中准备运行环境，诊断不能触发安装或 npm。
    status = "on-demand";
    message = "首次使用时按需准备运行环境";
  } else {
    status = "ready";
  }

  return {
    providerConfigId: provider.id,
    type: provider.type,
    sessionProvider: providerTypeToSessionProvider(provider.type),
    displayName: provider.displayName,
    enabled,
    configured,
    status,
    ...(message ? { message } : {}),
    capabilities: providerCapabilitiesForType(provider.type),
  };
}

/**
 * 构建无需联网的 Provider 诊断摘要。输入可能包含凭据和本机路径，输出只保留
 * 用户可理解的配置状态，并限制数量以控制诊断响应体积。
 */
export function buildProviderRuntimeDiagnostics(
  providers: readonly StoredProviderConfig[],
): ProviderRuntimeDiagnostic[] {
  return providers
    .slice()
    .sort((left, right) => left.order - right.order)
    .slice(0, MAX_PROVIDER_CONFIGS)
    .map(buildDiagnostic);
}
