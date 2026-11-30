import { resolveConsoleProviderCapabilities } from "./console-provider-capabilities.js?v=console-provider-capabilities-20260912-schedule-recovery-20261020-handoff-20261119-antigravity-20261123-capabilities-deveco-code-20261126";

// 与 Gateway 配置上限一致，包含旧 64 份配置后追加的官方项。
const MAX_SESSION_PROVIDERS = 65;

function normalizedProviderValue(value) {
  return String(value || "").trim();
}

export function sessionProviderOptionValue(catalog) {
  return normalizedProviderValue(catalog?.providerConfigId)
    || normalizedProviderValue(catalog?.provider);
}

export function enabledSessionProviderCatalogs(summary = {}, sessionType = "development") {
  const providers = Array.isArray(summary?.models?.providers)
    ? summary.models.providers.slice(0, MAX_SESSION_PROVIDERS)
    : [];
  return providers.filter((catalog) => (
    catalog?.enabled !== false && Boolean(sessionProviderOptionValue(catalog))
      && resolveConsoleProviderCapabilities(catalog).sessionTypes.includes(sessionType)
  ));
}

export function resolveSessionProviderCatalog(summary, value, fallbackProvider = "", sessionType = "development") {
  const normalizedValue = normalizedProviderValue(value);
  const normalizedFallback = normalizedProviderValue(fallbackProvider);
  if (!normalizedValue && !normalizedFallback) {
    return undefined;
  }
  const catalogs = enabledSessionProviderCatalogs(summary, sessionType);
  if (normalizedValue) {
    const configMatch = catalogs.find((catalog) => (
      normalizedProviderValue(catalog?.providerConfigId) === normalizedValue
    ));
    if (configMatch) {
      return configMatch;
    }
    const providerMatch = catalogs.find((catalog) => (
      normalizedProviderValue(catalog?.provider) === normalizedValue
    ));
    if (providerMatch) {
      return providerMatch;
    }
    return undefined;
  }
  return catalogs.find((catalog) => (
    normalizedProviderValue(catalog?.provider) === normalizedFallback
  ));
}

export function defaultSessionProviderOptionValue(summary, currentValue = "", sessionType = "development") {
  const catalogs = enabledSessionProviderCatalogs(summary, sessionType);
  const current = resolveSessionProviderCatalog(summary, currentValue, "", sessionType);
  if (current) {
    return sessionProviderOptionValue(current);
  }
  if (normalizedProviderValue(currentValue)) return normalizedProviderValue(currentValue);
  const codex = catalogs.find((catalog) => (
    catalog?.providerType === "openai-compatible"
  )) || catalogs.find((catalog) => normalizedProviderValue(catalog?.provider) === "codex");
  return sessionProviderOptionValue(codex || catalogs[0]);
}

export function resolveSessionProviderCapabilities(summary, session) {
  const catalog = resolveSessionProviderCatalog(
    summary,
    session?.providerConfigId,
    session?.provider,
  );
  return resolveConsoleProviderCapabilities(catalog || session);
}
