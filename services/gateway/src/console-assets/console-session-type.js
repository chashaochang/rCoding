export const ASSISTANT_SESSION_GROUP_KEY = "__assistant__";
export const CONVERSATION_SESSION_SECTION_KEY = "__conversation_section__";
export const DEVELOPMENT_SESSION_SECTION_KEY = "__development_section__";

export function normalizeSessionType(value) {
  return value === "assistant" ? "assistant" : "development";
}

export function isAssistantSession(session) {
  return normalizeSessionType(session?.sessionType) === "assistant";
}

export function assistantSessionCapability(capabilities) {
  const value = capabilities?.assistantSessions;
  if (!value || typeof value !== "object") {
    return {
      supported: false,
      reason: "gateway_unsupported",
      codexVersion: "",
    };
  }
  return {
    supported: value.supported === true,
    reason: value.supported === true ? null : String(value.reason || "gateway_unsupported"),
    codexVersion: String(value.codexVersion || ""),
  };
}

export function assistantSessionCapabilityMessage(capability) {
  switch (capability?.reason) {
    case "codex_version_too_old":
      return capability.codexVersion
        ? tf("当前 Codex {version} 不支持日常助手，请先升级 Codex CLI。", { version: capability.codexVersion })
        : t("当前 Codex 版本不支持日常助手，请先升级 Codex CLI。");
    case "codex_version_unknown":
      return t("无法确认 Codex 版本，暂不能创建日常助手。");
    default:
      return t("当前 Gateway 暂不支持日常助手，请先升级 Gateway。");
  }
}

export function buildSessionCreatePayload(input = {}) {
  const sessionType = normalizeSessionType(input.sessionType);
  const payload = {
    sessionType,
    prompt: String(input.prompt || ""),
    provider: sessionType === "assistant"
      ? "codex"
      : String(input.provider || "codex").trim() || "codex",
  };
  const providerConfigId = String(input.providerConfigId || "").trim();
  if (providerConfigId) payload.providerConfigId = providerConfigId;
  if (sessionType === "development") {
    payload.workspacePath = String(input.workspacePath || "").trim();
    for (const key of ["agentPreset", "permissionMode"]) {
      const value = String(input[key] || "").trim();
      if (value) {
        payload[key] = value;
      }
    }
    const skillName = typeof input.skill === "object"
      ? String(input.skill?.name || "").trim()
      : String(input.skill || "").trim();
    if (skillName) {
      payload.skill = { name: skillName };
    }
  }
  for (const key of ["model", "reasoningEffort", "serviceTier"]) {
    const value = String(input[key] || "").trim();
    if (value) {
      payload[key] = value;
    }
  }
  return payload;
}

export function sessionGroupKey(session) {
  if (isAssistantSession(session)) {
    return ASSISTANT_SESSION_GROUP_KEY;
  }
  const workspacePath = String(session?.workspacePath || "").trim();
  return workspacePath || "__unset_workspace__";
}

export function sessionGroupTitle(group) {
  if (group?.key === ASSISTANT_SESSION_GROUP_KEY) {
    return t("日常助手");
  }
  const workspacePath = String(group?.workspacePath || "").trim();
  if (!workspacePath) {
    return t("未设置目录");
  }
  const parts = workspacePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || workspacePath;
}

export function sessionListSections(groups) {
  const source = Array.isArray(groups) ? groups : [];
  const assistantGroup = source.find((group) => group?.sessionType === "assistant");
  const developmentGroups = source.filter((group) => group?.sessionType !== "assistant");
  const sections = [];

  if (assistantGroup) {
    sections.push({
      key: CONVERSATION_SESSION_SECTION_KEY,
      title: t("对话"),
      sessionType: "assistant",
      count: assistantGroup.count ?? assistantGroup.sessions?.length ?? 0,
      sessions: assistantGroup.sessions ?? [],
      groups: [],
      priority: assistantGroup.priority ?? 0,
      hasActiveSession: assistantGroup.hasActiveSession === true,
      hasSelectedSession: assistantGroup.hasSelectedSession === true,
    });
  }

  if (developmentGroups.length > 0) {
    sections.push({
      key: DEVELOPMENT_SESSION_SECTION_KEY,
      title: t("研发"),
      sessionType: "development",
      count: developmentGroups.reduce((total, group) => total + (group.count ?? 0), 0),
      sessions: [],
      groups: developmentGroups,
      priority: developmentGroups.reduce(
        (current, group) => Math.max(current, group.priority ?? 0),
        0,
      ),
      hasActiveSession: developmentGroups.some((group) => group.hasActiveSession === true),
      hasSelectedSession: developmentGroups.some((group) => group.hasSelectedSession === true),
    });
  }

  return sections;
}
import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
