import type { PiAgentSdkModule } from "./pi-agent-sdk-installer.js";
import type { PiAgentProviderConfig } from "./provider-config.js";
import { normalizePiModelSettings, type PiModelCompat, type PiModelDefinition } from "./pi-agent-model-config.js";
import { resolveExplicitModelCapability } from "./model-reasoning-policy.js";

export type PiModelRuntime = Awaited<ReturnType<PiAgentSdkModule["ModelRuntime"]["create"]>>;
type Model = Record<string, any>;

/** 返回 Provider 明确声明的模型 ID；空数组表示沿用 SDK 目录发现。 */
export function configuredPiModelIds(
  provider: PiAgentProviderConfig,
  settings = normalizePiModelSettings(provider as unknown as Record<string, unknown>),
): string[] {
  return [...new Set([
    ...provider.models,
    provider.defaultModel,
    ...(settings.modelDefinitions ?? []).map((model) => model.id),
  ].map((id) => id.trim()).filter(Boolean))];
}

function endpoint(value: unknown): string | undefined {
  try { return typeof value === "string" && value ? new URL(value).href.replace(/\/+$/, "") : undefined; }
  catch { return undefined; }
}

function nativeApi(providerId: string, model: Model | undefined): string {
  if (typeof model?.api === "string") return model.api;
  if (providerId === "anthropic") return "anthropic-messages";
  if (providerId === "google") return "google-generative-ai";
  return "openai-completions";
}

/** 只复制模型元数据；api/baseUrl/compat 按当前连接重建，不能继承其他端点的能力。 */
function definition(id: string, model: Model | undefined, override: PiModelDefinition | undefined,
  provider: PiAgentProviderConfig): Record<string, unknown> {
  // registerProvider 接收完整扩展模型，不会套用 models.json 的缺省字段。
  // 显式补齐 Pi JSON 模型的保守默认值，避免未知模型在计费/上下文处理时缺字段。
  const result: Record<string, unknown> = { id, name: id, reasoning: false, input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 };
  if (model) {
    for (const key of ["name", "reasoning", "input", "cost", "contextWindow", "maxTokens", "thinkingLevelMap", "inputLimits", "promptCache", "samplingParams", "samplingParamsByThinkingLevel"] as const) {
      if (model[key] !== undefined) result[key] = structuredClone(model[key]);
    }
  } else {
    // 旧配置没有模型元数据时，用户选定的推理档位是唯一显式能力声明。
    // 上下文/输出沿用 Pi JSON 模型的默认值，不按型号猜测。
    result.reasoning = Boolean(provider.thinkingLevel && provider.thinkingLevel !== "off");
  }
  const merged: Record<string, unknown> = { ...result, ...structuredClone(override ?? {}) };
  if (override?.cost) {
    const prices = result.cost as Record<string, number>;
    // 用户编辑的是平价费率；未填写的项继承，旧的原生阶梯价格不能覆盖这些显式值。
    merged.cost = { input: prices.input, output: prices.output, cacheRead: prices.cacheRead, cacheWrite: prices.cacheWrite, ...override.cost };
  }
  if (override?.contextWindow !== undefined && override.maxTokens === undefined) {
    merged.maxTokens = Math.min(Number(merged.maxTokens), override.contextWindow);
  }
  if (Number(merged.maxTokens ?? 16384) > Number(merged.contextWindow ?? 128000)) {
    throw new Error("PI 模型最大输出不能超过上下文窗口");
  }
  return merged;
}

function compatibleDefaults(api: string): PiModelCompat {
  if (api === "anthropic-messages") return { supportsStrictTools: false };
  if (api.startsWith("openai-")) return { supportsStrictMode: false };
  return {};
}

/** 四个入口共用一次原生注册；不读 CLI 配置，不创建会话，不隐式访问网络。 */
export async function createPiModelRuntime(sdk: PiAgentSdkModule, provider: PiAgentProviderConfig,
  signal?: AbortSignal): Promise<{ runtime: PiModelRuntime; providerId: string }> {
  signal?.throwIfAborted();
  const settings = normalizePiModelSettings(provider as unknown as Record<string, unknown>);
  const providerId = provider.modelProvider.trim();
  if (!providerId) throw new Error("pi_agent_model_provider_required");
  const runtime = await sdk.ModelRuntime.create({
    refreshOnCreate: false, allowModelNetwork: false, signal, modelsPath: null,
    ...(sdk.InMemoryCredentialStore ? { credentials: new sdk.InMemoryCredentialStore() } : {}),
  });
  signal?.throwIfAborted();
  const catalog = (runtime.getModels?.(providerId) ?? []).slice(0, 256) as Model[];
  const defaults = provider.defaultModel ? runtime.getModel(providerId, provider.defaultModel) as Model | undefined : undefined;
  const baseline = defaults ?? catalog[0];
  const baseUrl = provider.baseUrl?.trim();
  const customEndpoint = Boolean(baseUrl && (!endpoint(baseline?.baseUrl) || endpoint(baseUrl) !== endpoint(baseline?.baseUrl)));
  const baselineApi = nativeApi(providerId, baseline);
  // 兼容 OpenAI 的旧配置对齐 Pi 自定义模型默认接法；Responses 可在配置中明确选择。
  const selectedApi: string = settings.modelApi && settings.modelApi !== "auto" ? settings.modelApi
    : customEndpoint && (providerId === "openai" || baselineApi === "openai-responses")
      ? "openai-completions" : baselineApi;
  const custom = customEndpoint || settings.modelApi !== "auto" && selectedApi !== baselineApi;
  const compat: PiModelCompat = { ...(custom ? compatibleDefaults(selectedApi) : {}), ...settings.modelCompat };
  if (provider.models.length > 256) throw new Error("PI 模型最多支持 256 项");
  const configuredIds = configuredPiModelIds(provider, settings);
  // 扩展注册会替换整个提供方目录；合并原有模型，保留历史会话切换内置型号的能力。
  // 保存名单、模型定义和内置目录均受各自 256 项上限约束，总量仍由下方去重后的数组控制。
  const ids = [...new Set([...configuredIds, ...catalog.map(model => model.id as string)])];
  const overrides = new Map(settings.modelDefinitions?.map(model => [model.id, model]));
  const models = ids.map(id => {
    const existing = runtime.getModel(providerId, id) as Model | undefined;
    const providerOverride = overrides.get(id);
    const explicit = resolveExplicitModelCapability(provider, id)?.entry;
    // 模型能力中心显式覆盖叠加在 Provider 定义之上，方便在一个地方统一更新上下文/输出/多模态/价格/推理。
    const override: PiModelDefinition | undefined = explicit ? {
      ...(providerOverride ?? { id }),
      ...(explicit.displayName !== undefined ? { name: explicit.displayName } : {}),
      reasoning: explicit.efforts.length > 0,
      ...(explicit.input !== undefined ? { input: [...explicit.input] } : {}),
      ...(explicit.contextWindow !== undefined ? { contextWindow: explicit.contextWindow } : {}),
      ...(explicit.maxTokens !== undefined ? { maxTokens: explicit.maxTokens } : {}),
      ...(explicit.cost !== undefined ? { cost: { ...(providerOverride?.cost ?? {}), ...explicit.cost } } : {}),
    } : providerOverride;
    const actualApi = override?.api ?? (!custom && settings.modelApi === "auto" && existing?.api ? existing.api : selectedApi);
    const changedRoute = customEndpoint || Boolean(existing?.api && actualApi !== existing.api);
    const entry = definition(id, existing, override, provider);
    entry.api = actualApi;
    // 每个模型按最终协议重建能力，不能把另一个 API 的内置高级工具标记带过来。
    entry.compat = {
      ...(changedRoute ? compatibleDefaults(actualApi) : existing?.compat),
      ...settings.modelCompat, ...override?.compat,
    };
    return entry;
  });
  if (baseUrl || models.length || Object.keys(compat).length || settings.modelApi !== "auto") {
    runtime.registerProvider(providerId, {
      ...(baseUrl ? { baseUrl } : {}),
      ...(custom || settings.modelApi !== "auto" || !baseline ? { api: selectedApi } : {}),
      ...(Object.keys(compat).length ? { compat } : {}),
      ...(models.length ? { models } : {}),
    });
  }
  if (provider.apiKey?.trim()) await runtime.setRuntimeApiKey(providerId, provider.apiKey.trim());
  signal?.throwIfAborted();
  return { runtime, providerId };
}

/** 仅声明工具以验证协议，永不提供 execute，故连接测试无法访问工作区。 */
export const PI_CONNECTION_PROBE_TOOL = {
  name: "rcoding_connection_probe",
  description: "Connection capability probe. Do not call this tool.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  constrainedSampling: { type: "json_schema", strict: "prefer" },
};
