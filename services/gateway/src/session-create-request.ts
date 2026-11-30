import { parseCodexSkillSelection } from "./codex-extension-route.js";
import {
  parseSessionPermissionMode,
  parseSessionReasoningEffort,
  parseSessionServiceTier,
  parseSessionType,
  type SessionProvider,
} from "./session.js";
import type { StartSessionRequest } from "./codex-session-manager.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optionalProviderConfigId(value: unknown): string | undefined {
  const providerConfigId = optionalString(value);
  if (!providerConfigId) {
    return undefined;
  }
  if (providerConfigId.length > 160) {
    throw new Error("invalid_provider_config_id");
  }
  return providerConfigId;
}

function optionalAgentPreset(value: unknown): string | undefined {
  const agentPreset = optionalString(value);
  if (!agentPreset) {
    return undefined;
  }
  if (agentPreset.length > 160 || agentPreset.includes("\0")) {
    throw new Error("invalid_agent_preset");
  }
  return agentPreset;
}

function parseProvider(value: unknown): SessionProvider | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (value === "codex" || value === "claude-code" || value === "pi-agent"
    || value === "deepseek-harness" || value === "antigravity" || value === "deveco-code") {
    return value;
  }
  throw new Error("unsupported_provider");
}

export function parseStartSessionBody(value: unknown): StartSessionRequest {
  if (!isRecord(value)) {
    throw new Error("invalid_request");
  }
  const prompt = value.prompt;
  // prompt 是原文而非配置字段，trim 仅用于拒绝纯空白正文。
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new Error("prompt_required");
  }
  const sessionType = parseSessionType(value.sessionType);
  const providerConfigId = optionalProviderConfigId(value.providerConfigId);
  const agentPreset = optionalAgentPreset(value.agentPreset);
  const runtimeConfig = {
    model: optionalString(value.model),
    reasoningEffort: value.reasoningEffort === null
      ? null : parseSessionReasoningEffort(value.reasoningEffort),
    serviceTier:
      value.serviceTier === null
        ? null
        : parseSessionServiceTier(value.serviceTier),
    permissionMode: parseSessionPermissionMode(value.permissionMode),
  };
  const skillName = parseCodexSkillSelection(value.skill)?.name;
  const args = Array.isArray(value.args)
    && value.args.every((item) => typeof item === "string")
    ? value.args as string[]
    : undefined;

  if (sessionType === "assistant") {
    const provider = parseProvider(value.provider);
    if (provider && provider !== "codex") {
      throw new Error("assistant_provider_must_be_codex");
    }
    if (skillName) {
      throw new Error("assistant_skill_unsupported");
    }
    if (runtimeConfig.permissionMode) {
      throw new Error("assistant_permission_fixed");
    }
    return {
      sessionType,
      workspacePath: undefined,
      prompt,
      title: optionalString(value.title),
      args,
      provider: "codex",
      ...(providerConfigId ? { providerConfigId } : {}),
      ...(agentPreset ? { agentPreset } : {}),
      runtimeConfig,
    };
  }

  const workspacePath = optionalString(value.workspacePath);
  if (!workspacePath) {
    throw new Error("workspace_required");
  }
  return {
    sessionType,
    workspacePath,
    prompt,
    title: optionalString(value.title),
    args,
    provider: parseProvider(value.provider),
    ...(providerConfigId ? { providerConfigId } : {}),
    ...(agentPreset ? { agentPreset } : {}),
    runtimeConfig,
    skillName,
  };
}
