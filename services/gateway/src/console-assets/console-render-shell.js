export const THEME_MODES = ["system", "light", "dark"];
export const THEME_FAMILIES = ["openclaw", "rcoding"];

export function normalizeThemeMode(value) {
  return THEME_MODES.includes(value) ? value : "system";
}

export function normalizeThemeFamily(value) {
  return THEME_FAMILIES.includes(value) ? value : "openclaw";
}

export function nextThemeMode(value) {
  const current = normalizeThemeMode(value);
  const index = THEME_MODES.indexOf(current);
  return THEME_MODES[(index + 1) % THEME_MODES.length];
}

export function resolveThemeMode(value, matchMedia = globalThis.matchMedia) {
  const mode = normalizeThemeMode(value);
  if (mode !== "system") {
    return mode;
  }
  return matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
}

export function applyConsoleTheme(documentElement, selection = {}, matchMedia = globalThis.matchMedia) {
  const mode = normalizeThemeMode(selection.mode);
  const family = normalizeThemeFamily(selection.family);
  const resolvedMode = resolveThemeMode(mode, matchMedia);
  if (documentElement?.dataset) {
    documentElement.dataset.themeMode = mode;
    documentElement.dataset.theme = family;
    documentElement.dataset.resolvedTheme = resolvedMode;
  }
  return { mode, family, resolvedMode };
}

export function updateThemeToggleButton(button, selection) {
  if (!button) {
    return;
  }
  const modeLabels = {
    system: t("系统"),
    light: t("浅色"),
    dark: t("深色"),
  };
  const resolvedLabel = selection.resolvedMode === "dark" ? t("深色") : t("浅色");
  const modeLabel = modeLabels[selection.mode] || t("系统");
  const title = selection.mode === "system"
    ? tf("主题：系统（{resolved}）", { resolved: resolvedLabel })
    : tf("主题：{mode}", { mode: modeLabel });
  button.setAttribute("aria-pressed", selection.resolvedMode === "dark" ? "true" : "false");
  button.title = tf("{title}，点击切换", { title });
  button.setAttribute("aria-label", button.title);
  for (const icon of button.querySelectorAll?.("[data-theme-icon]") || []) {
    icon.classList.toggle("hidden", icon.dataset.themeIcon !== selection.mode);
  }
  const label = button.querySelector?.(".theme-mode-label");
  if (label) {
    label.textContent = modeLabel;
  }
}
import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
