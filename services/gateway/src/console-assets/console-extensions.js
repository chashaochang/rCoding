import { createExtensionSourceSwitcher } from "./console-extension-source-switcher.js?v=extension-tools-20261105";
import {
  extensionTabCount,
  extensionVisualModel,
} from "./console-extension-visual.js";
import {
  extensionAvailabilityLabel,
  extensionAvailabilityTone,
  extensionCategoryIcon,
  extensionCategoryRequiresWorkspace,
  extensionModeLabel,
  extensionRuntimeLabel,
  isCodexExtensionSource,
  normalizeExtensionSources,
  runtimeExtensionCacheKey,
  runtimeExtensionItemView,
  selectExtensionCategoryId,
  selectExtensionSourceId,
} from "./console-extension-center.js?v=console-extension-center-20261016-claude-user-extensions-schedule-recovery-20261020-console-hierarchy-20261020";
import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const EXTENSION_RENDER_LIMIT = 60;

const EXTENSION_ICON_MARKUP = {
  plugin: '<path d="M8.5 2a2.5 2.5 0 0 0 0 5H10v3H7V8.5a2.5 2.5 0 1 0-5 0v7A2.5 2.5 0 0 0 4.5 18H10v-3h3v1.5a2.5 2.5 0 1 0 5 0V13h-3v-3h3V4.5A2.5 2.5 0 0 0 15.5 2z"></path>',
  skill: '<path d="m12 3-1.5 3.5L7 8l3.5 1.5L12 13l1.5-3.5L17 8l-3.5-1.5z"></path><path d="m5 14-.8 1.8L2.5 16.5l1.7.7L5 19l.8-1.8 1.7-.7-1.7-.7z"></path><path d="m18.5 14-.7 1.5-1.5.7 1.5.7.7 1.6.7-1.6 1.6-.7-1.6-.7z"></path>',
  app: '<rect x="3" y="3" width="7" height="7" rx="2"></rect><rect x="14" y="3" width="7" height="7" rx="2"></rect><rect x="3" y="14" width="7" height="7" rx="2"></rect><rect x="14" y="14" width="7" height="7" rx="2"></rect>',
  mcp: '<path d="M9 7V3"></path><path d="M15 7V3"></path><path d="M7 7h10v3a5 5 0 0 1-5 5v0a5 5 0 0 1-5-5z"></path><path d="M12 15v6"></path>',
  hook: '<path d="M12 3v9a4 4 0 1 1-4-4"></path><path d="m9 3 3 3 3-3"></path>',
  detail: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12"></path><circle cx="12" cy="12" r="2.5"></circle>',
  install: '<path d="M12 3v12"></path><path d="m7 10 5 5 5-5"></path><path d="M5 21h14"></path>',
  uninstall: '<path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="m19 6-1 15H6L5 6"></path><path d="M10 11v5"></path><path d="M14 11v5"></path>',
  authorize: '<circle cx="8" cy="15" r="4"></circle><path d="m11 12 8-8"></path><path d="m15 4 3 3"></path>',
  connect: '<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.1 1"></path><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.1-1"></path>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path>',
};

function stringValue(value) {
  return typeof value === "string" ? value.trim() : "";
}

function createElement(tagName, className = "", content = "") {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function extensionIcon(name, className = "") {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.classList.add("extension-action-icon");
  if (className) icon.classList.add(className);
  icon.innerHTML = EXTENSION_ICON_MARKUP[name] || EXTENSION_ICON_MARKUP.plugin;
  return icon;
}

function extensionVisual(item, kind) {
  const model = extensionVisualModel(item, kind);
  const visual = createElement("div", `extension-visual ${model.kind}`);
  visual.style.setProperty("--extension-brand", model.brandColor);
  visual.style.setProperty("--extension-foreground", model.foregroundColor);
  const fallback = createElement("span", "extension-visual-fallback");
  if (model.kind === "plugin") {
    fallback.textContent = model.fallbackText;
  } else {
    fallback.append(extensionIcon(model.kind, "extension-visual-type-icon"));
  }
  visual.append(fallback);

  const appendLogo = (url, className) => {
    if (!url) return;
    const logo = createElement("img", `extension-logo ${className}`);
    logo.src = url;
    logo.alt = "";
    logo.loading = "lazy";
    logo.decoding = "async";
    logo.referrerPolicy = "no-referrer";
    logo.width = 40;
    logo.height = 40;
    logo.setAttribute("aria-hidden", "true");
    logo.addEventListener("error", () => {
      logo.hidden = true;
    }, { once: true });
    visual.append(logo);
  };
  const lightLogoUrl = model.logoUrl || model.logoUrlDark;
  appendLogo(lightLogoUrl, "extension-logo-light");
  if (model.logoUrlDark && model.logoUrlDark !== lightLogoUrl) {
    visual.classList.add("has-dark-logo");
    appendLogo(model.logoUrlDark, "extension-logo-dark");
  }
  return visual;
}

function itemSearchText(item) {
  return [
    item.displayName,
    item.name,
    item.title,
    item.description,
    item.shortDescription,
    item.marketplaceName,
    item.sourceType,
    item.eventName,
    item.handlerType,
    item.source,
    item.id,
    item.kind,
    item.scope,
    item.status,
    item.revision,
    ...(Array.isArray(item.pluginDisplayNames) ? item.pluginDisplayNames : []),
  ].map(stringValue).join(" ").toLowerCase();
}

export function filterAndLimitExtensions(items, query, limit = EXTENSION_RENDER_LIMIT) {
  const normalizedQuery = stringValue(query).toLowerCase();
  const matched = normalizedQuery
    ? items.filter((item) => itemSearchText(item).includes(normalizedQuery))
    : [...items];
  return {
    items: matched.slice(0, limit),
    total: matched.length,
    truncated: matched.length > limit,
  };
}

export function selectRecentWorkspacePath(summary = {}, currentPath = "") {
  const workspaces = (summary.workspaces || [])
    .filter((workspace) => stringValue(workspace.id));
  const paths = new Set(workspaces.map((workspace) => stringValue(workspace.id)));
  if (currentPath && paths.has(currentPath)) return currentPath;
  const recent = [...workspaces]
    .sort((left, right) => {
      const rightTime = Date.parse(right.latestActivityAt || 0) || 0;
      const leftTime = Date.parse(left.latestActivityAt || 0) || 0;
      return rightTime - leftTime;
    })[0];
  return stringValue(recent?.id) || stringValue(workspaces[0]?.id);
}

export function extensionAuthStatusLabel(status) {
  if (status === "oAuth") return t("OAuth 已连接");
  if (status === "bearerToken") return t("令牌已配置");
  if (status === "notLoggedIn") return t("未登录");
  return t("无需登录");
}

function pluginSourceLabel(sourceType) {
  if (sourceType === "local") return t("本地");
  if (sourceType === "git") return "Git";
  if (sourceType === "npm") return "npm";
  if (sourceType === "remote") return t("远程");
  return t("来源未知");
}

function hookTrustLabel(trustStatus) {
  if (trustStatus === "trusted") return t("已信任");
  if (trustStatus === "untrusted") return t("未信任");
  return trustStatus || t("信任状态未知");
}

function statusTag(label, tone = "muted") {
  const node = createElement("span", `status-pill ${tone}`, label);
  return node;
}

export function createExtensionCenterController({
  state,
  elements,
  requestJson: unscopedRequestJson,
  notify,
  getSummary,
  confirmAction = async () => false,
  refreshSelect = () => {},
}) {
  // 查询与安装/卸载等操作必须绑定同一个来源，不能退回官方默认配置。
  async function requestJson(url, options) {
    const sourceId = state.extensionSourceId;
    const providerId = currentSource()?.providerId;
    const scoped = url.startsWith("/codex/extensions");
    if (providerId && scoped) {
      url += `${url.includes("?") ? "&" : "?"}providerId=${encodeURIComponent(providerId)}`;
    }
    const result = await unscopedRequestJson(url, options);
    if (scoped && sourceId !== state.extensionSourceId) {
      throw Object.assign(new Error(t("扩展来源已切换，请重试。")), { code: "extension_source_changed" });
    }
    return result;
  }
  const sourceSwitcher = createExtensionSourceSwitcher({
    root: elements.sourceSwitcher, onSelect: selectSource,
    runtimeLabel: extensionRuntimeLabel, emptyLabel: () => t("没有可用扩展来源"),
  });
  let searchTimer = 0;
  let dialogReturnFocus = null;
  let dialogPluginDetail = null;
  let mcpAuthWindow = null;
  let mcpAuthGeneration = 0;

  function extensionRuntimeLists() {
    if (!(state.extensionRuntimeLists instanceof Map)) {
      state.extensionRuntimeLists = new Map();
    }
    return state.extensionRuntimeLists;
  }

  function currentSource() {
    return (state.extensionSources || []).find(
      (source) => source.sourceId === state.extensionSourceId,
    ) || null;
  }

  function currentCategory() {
    return currentSource()?.categories?.find(
      (category) => category.id === state.extensionTab,
    ) || null;
  }

  function currentRuntimeEntry() {
    const source = currentSource();
    if (!source || isCodexExtensionSource(source)) return null;
    return extensionRuntimeLists().get(runtimeExtensionCacheKey(
      source,
      state.extensionTab,
      state.extensionWorkspacePath,
    )) || null;
  }

  function updateWorkspaceOptions() {
    const summary = getSummary() || {};
    const nextPath = selectRecentWorkspacePath(summary, state.extensionWorkspacePath);
    state.extensionWorkspacePath = nextPath;
    elements.workspaceSelect.replaceChildren();
    for (const workspace of summary.workspaces || []) {
      const path = stringValue(workspace.id);
      if (!path) continue;
      const option = createElement("option", "", workspace.label || path);
      option.value = path;
      option.title = workspace.sublabel || path;
      option.selected = path === nextPath;
      elements.workspaceSelect.append(option);
    }
    if (!elements.workspaceSelect.options.length) {
      const option = createElement("option", "", t("没有可用工作区"));
      option.value = "";
      elements.workspaceSelect.append(option);
    }
    refreshSelect(elements.workspaceSelect);
  }

  function setLoading(loading) {
    state.extensionLoading = loading;
    elements.refreshButton.disabled = loading;
    elements.searchInput.disabled = loading && !currentItems().length;
    elements.workspaceSelect.disabled = loading;
    refreshSelect(elements.workspaceSelect);
    render();
  }

  function currentItems() {
    const source = currentSource();
    if (!source) return [];
    if (!isCodexExtensionSource(source)) {
      return currentRuntimeEntry()?.items || [];
    }
    if (state.extensionTab === "skills") return state.extensionSkills;
    if (state.extensionTab === "apps") return state.extensionApps;
    if (state.extensionTab === "mcp") return state.extensionMcpServers;
    if (state.extensionTab === "hooks") return state.extensionHooks;
    return state.extensionPlugins;
  }

  function currentLoaded() {
    const source = currentSource();
    if (!source) return false;
    if (!isCodexExtensionSource(source)) {
      return currentRuntimeEntry()?.loaded === true;
    }
    return Boolean(state.extensionLoaded[state.extensionTab]);
  }

  function categoryCount(source, tab) {
    if (isCodexExtensionSource(source)) {
      return extensionTabCount(state, tab);
    }
    const entry = extensionRuntimeLists().get(runtimeExtensionCacheKey(
      source,
      tab,
      state.extensionWorkspacePath,
    ));
    return entry?.loaded ? entry.items.length : null;
  }

  function renderSourceControls() {
    const sources = state.extensionSources || [];
    const source = currentSource();
    sourceSwitcher.render(sources, state.extensionSourceId, state.extensionLoading);
    elements.sourceStatus.replaceChildren();
    if (!source) return;
    const availabilityTone = source.availability === "available"
      ? "ok"
      : source.availability === "isolated"
        ? "attention"
        : "muted";
    elements.sourceStatus.append(
      statusTag(extensionRuntimeLabel(source.runtimeType)),
      statusTag(t(extensionAvailabilityLabel(source.availability)), availabilityTone),
    );
    if (source.statusMessage) {
      elements.sourceStatus.append(
        createElement("span", "subtle", t(source.statusMessage)),
      );
    }
  }

  function renderCategoryTabs() {
    const source = currentSource();
    elements.tabs.replaceChildren();
    for (const category of source?.categories || []) {
      const active = category.id === state.extensionTab;
      const button = createElement("button");
      button.type = "button";
      button.role = "tab";
      button.dataset.extensionTab = category.id;
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
      button.classList.toggle("active", active);
      const icon = createElement("span", "extension-tab-icon");
      icon.setAttribute("aria-hidden", "true");
      icon.append(extensionIcon(extensionCategoryIcon(category.id)));
      const count = categoryCount(source, category.id);
      const countNode = createElement(
        "span",
        "extension-tab-count",
        count === null ? "--" : String(count),
      );
      countNode.dataset.extensionCount = category.id;
      button.append(
        icon,
        createElement("span", "extension-tab-label", t(category.label)),
        countNode,
      );
      elements.tabs.append(button);
    }
  }

  function renderToolbar() {
    renderSourceControls();
    renderCategoryTabs();
    const source = currentSource();
    const category = currentCategory();
    elements.workspaceField.classList.toggle(
      "hidden",
      !extensionCategoryRequiresWorkspace(source, state.extensionTab),
    );
    const oauthBusy = state.extensionLoading || Boolean(state.extensionActionKey);
    const pendingOauth = state.extensionMcpOauthPending;
    elements.oauthManualPanel.classList.toggle("hidden", !isCodexExtensionSource(source) || !pendingOauth);
    if (pendingOauth) elements.oauthAuthorizationLink.href = pendingOauth.authorizationUrl;
    else elements.oauthAuthorizationLink.removeAttribute("href");
    elements.oauthAuthorizationCopyButton.disabled = !pendingOauth;
    elements.oauthCallbackUrlInput.disabled = oauthBusy;
    elements.oauthCallbackSubmitButton.disabled = oauthBusy;
    elements.oauthCallbackCancelButton.disabled = oauthBusy;
    elements.oauthManualStatus.textContent = pendingOauth
      ? tf("正在完成 {name} 授权", { name: pendingOauth.serverName })
      : "";
    elements.categoryStatus.textContent = category
      ? t(extensionModeLabel(category.mode))
      : "";
    elements.error.textContent = state.extensionError;
  }

  function emptyStateCopy() {
    const source = currentSource();
    const category = currentCategory();
    if (!source) {
      return {
        title: t("没有可用扩展来源"),
        detail: t("请先在模型管理中配置并启用 Provider。"),
      };
    }
    if (!category) {
      return {
        title: t("当前来源没有可用分类"),
        detail: t(source.statusMessage || "可刷新后重试。"),
      };
    }
    if (!isCodexExtensionSource(source) && !state.extensionSearch) {
      const detail = currentRuntimeEntry()?.statusMessage
        || category.reason
        || source.statusMessage
        || "当前分类暂无可展示内容。";
      return {
        title: t(category.mode === "context-required"
          ? "需要会话上下文"
          : category.mode === "unavailable"
            ? "当前扩展分类暂不可用"
            : "暂无扩展数据"),
        detail: t(detail),
      };
    }
    if (state.extensionTab === "apps" && !state.extensionSearch) {
      if (state.extensionAppsMeta.supported === false
        || state.extensionAppsMeta.emptyReason === "unsupported") {
        return {
          title: t("当前 Codex 不支持 Apps"),
          detail: t("请更新 Codex 后刷新此页面。"),
        };
      }
      if (state.extensionAppsMeta.emptyReason === "account_has_no_apps") {
        return {
          title: t("当前 Codex 账号没有可访问的 Apps"),
          detail: t("Apps 取决于当前 Codex 登录账号和工作区权限。"),
        };
      }
      return {
        title: t("当前没有可用的 Apps"),
        detail: t("当前账号或工作区暂未提供 Apps。"),
      };
    }
    if (state.extensionTab === "hooks" && !state.extensionSearch) {
      return {
        title: t("当前工作区没有 Hooks"),
        detail: t("切换工作区或刷新后再查看。"),
      };
    }
    return {
      title: t(state.extensionSearch ? "没有匹配的扩展" : "暂无扩展数据"),
      detail: t(state.extensionSearch ? "请调整搜索关键词。" : "可刷新后重试。"),
    };
  }

  function appendEmpty() {
    const copy = emptyStateCopy();
    const empty = createElement("div", "empty-state extension-empty");
    empty.append(
      createElement("strong", "", state.extensionLoading ? t("正在加载…") : copy.title),
      createElement("span", "", state.extensionLoading ? t("正在读取扩展状态。") : copy.detail),
    );
    elements.list.append(empty);
  }

  function appendLimitNotice(total) {
    const notice = createElement(
      "div",
      "extension-limit-notice",
      tf("为保持页面流畅，仅显示前 {limit} 项，共 {total} 项。请使用搜索缩小范围。", {
        limit: EXTENSION_RENDER_LIMIT,
        total,
      }),
    );
    elements.list.append(notice);
  }

  function actionButton(label, action, key, tone = "ghost-button") {
    const iconName = action.includes("uninstall")
      ? "uninstall"
      : action.includes("install")
        ? "install"
        : action.includes("detail")
          ? "detail"
          : action.includes("oauth")
            ? "authorize"
            : action.includes("connect")
              ? "connect"
              : "copy";
    const button = createElement("button", `${tone} extension-action-button`);
    button.type = "button";
    button.title = label;
    button.dataset.extensionAction = action;
    button.dataset.extensionKey = key;
    button.disabled = Boolean(state.extensionActionKey);
    button.append(extensionIcon(iconName), createElement("span", "", label));
    return button;
  }

  function renderPlugins(items) {
    for (const plugin of items) {
      const row = createElement("article", "extension-row");
      const visual = extensionVisual(plugin, "plugin");
      const main = createElement("div", "extension-row-main");
      const heading = createElement("div", "extension-row-heading");
      heading.append(
        createElement("strong", "", plugin.displayName || plugin.name || t("未命名插件")),
        plugin.installed
          ? statusTag(t(plugin.enabled ? "已安装" : "已停用"), "muted")
          : statusTag(t("未安装")),
      );
      const description = createElement(
        "p",
        "extension-description",
        plugin.description || plugin.marketplaceName || t("暂无描述"),
      );
      const meta = createElement("div", "extension-meta");
      const versions = plugin.localVersion && plugin.version
        && plugin.localVersion !== plugin.version
        ? tf("本地 {local} · 最新 {latest}", {
          local: plugin.localVersion,
          latest: plugin.version,
        })
        : plugin.localVersion || plugin.version || t("版本未知");
      meta.append(
        createElement("span", "", plugin.marketplaceName || "Marketplace"),
        createElement("span", "", pluginSourceLabel(plugin.sourceType)),
        createElement("span", "", versions),
        createElement("span", "", (plugin.capabilities || []).join(" · ") || t("无能力说明")),
      );
      main.append(heading, description, meta);
      const actions = createElement("div", "extension-row-actions");
      actions.append(actionButton(t("详情"), "plugin-detail", plugin.id));
      if (plugin.installed) {
        actions.append(actionButton(t("卸载"), "plugin-uninstall", plugin.id, "danger-button"));
      } else {
        actions.append(actionButton(t("安装"), "plugin-install", plugin.id, "primary-button"));
      }
      row.append(visual, main, actions);
      elements.list.append(row);
    }
  }

  function renderApps(items) {
    for (const app of items) {
      const row = createElement("article", "extension-row");
      const visual = extensionVisual(app, "app");
      const main = createElement("div", "extension-row-main");
      const heading = createElement("div", "extension-row-heading");
      const status = app.callable
        ? [t("可调用"), "ok"]
        : app.runtimeEnabled
          ? [t("已启用"), "attention"]
          : app.isAccessible
            ? [t("可访问"), "muted"]
            : [t("未连接"), "muted"];
      heading.append(
        createElement("strong", "", app.name || t("未命名 App")),
        statusTag(status[0], status[1]),
      );
      const meta = createElement("div", "extension-meta");
      const plugins = Array.isArray(app.pluginDisplayNames)
        ? app.pluginDisplayNames.filter(Boolean)
        : [];
      meta.append(
        createElement("span", "", t(app.isEnabled ? "目录已启用" : "目录已停用")),
        createElement("span", "", app.runtimeName || t("运行时未连接")),
        createElement("span", "", plugins.length ? plugins.join("、") : t("无插件来源")),
      );
      main.append(
        heading,
        createElement("p", "extension-description", app.description || t("暂无描述")),
        meta,
      );
      const actions = createElement("div", "extension-row-actions");
      if (app.installUrl && !app.isAccessible) {
        actions.append(actionButton(t("连接"), "app-connect", app.id, "primary-button"));
      }
      row.append(visual, main, actions);
      elements.list.append(row);
    }
  }

  function renderSkills(items) {
    for (const skill of items) {
      const row = createElement("article", "extension-row");
      const visual = extensionVisual(skill, "skill");
      const main = createElement("div", "extension-row-main");
      const heading = createElement("div", "extension-row-heading");
      heading.append(
        createElement("strong", "", skill.displayName || skill.name || t("未命名 Skill")),
        statusTag(t(skill.enabled ? "已启用" : "已停用"), "muted"),
      );
      main.append(
        heading,
        createElement("p", "extension-description", skill.shortDescription || skill.description || t("暂无描述")),
        createElement(
          "div",
          "extension-meta",
          (skill.dependencies || []).length
            ? tf("{count} 项依赖", { count: skill.dependencies.length })
            : "",
        ),
      );
      const toggle = createElement("label", "extension-switch");
      const input = createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(skill.enabled);
      input.disabled = Boolean(state.extensionActionKey);
      input.dataset.extensionSkillId = skill.id;
      toggle.append(input, createElement("span", "", t(skill.enabled ? "启用" : "停用")));
      row.append(visual, main, toggle);
      elements.list.append(row);
    }
  }

  function renderMcp(items) {
    for (const server of items) {
      const row = createElement("article", "extension-row");
      const visual = extensionVisual(server, "mcp");
      const main = createElement("div", "extension-row-main");
      const heading = createElement("div", "extension-row-heading");
      const status = extensionAuthStatusLabel(server.authStatus);
      heading.append(
        createElement("strong", "", server.title || server.name || t("未命名 MCP")),
        statusTag(status, server.authStatus === "notLoggedIn" ? "attention" : "muted"),
      );
      const meta = createElement("div", "extension-meta");
      meta.append(
        createElement("span", "", tf("{count} 个工具", { count: Number(server.toolCount || 0) })),
        createElement("span", "", tf("{count} 个资源", { count: Number(server.resourceCount || 0) })),
      );
      main.append(
        heading,
        createElement("p", "extension-description", server.description || server.name || t("暂无描述")),
        meta,
      );
      const actions = createElement("div", "extension-row-actions");
      if (server.authStatus === "notLoggedIn") {
        actions.append(actionButton(t("授权"), "mcp-oauth", server.name, "primary-button"));
      }
      row.append(visual, main, actions);
      elements.list.append(row);
    }
  }

  function renderHooks(items) {
    for (const hook of items) {
      const row = createElement("article", "extension-row");
      const visual = extensionVisual(hook, "hook");
      const main = createElement("div", "extension-row-main");
      const heading = createElement("div", "extension-row-heading");
      heading.append(
        createElement("strong", "", hook.name || hook.eventName || t("未命名 Hook")),
        statusTag(t(hook.enabled ? "已启用" : "已停用"), "muted"),
      );
      const meta = createElement("div", "extension-meta");
      meta.append(
        createElement("span", "", hook.eventName || t("事件未知")),
        createElement("span", "", hook.handlerType || t("处理器未知")),
        createElement("span", "", hook.source || t("来源未知")),
        createElement("span", "", hookTrustLabel(hook.trustStatus)),
        createElement("span", "", t(hook.managed ? "托管" : "工作区配置")),
      );
      main.append(
        heading,
        createElement(
          "p",
          "extension-description",
          hook.statusMessage || hook.matcher || tf("{seconds} 秒超时", {
            seconds: Number(hook.timeoutSec || 0),
          }),
        ),
        meta,
      );
      row.append(visual, main);
      elements.list.append(row);
    }
  }

  function renderRuntimeItems(items) {
    for (const item of items) {
      const view = runtimeExtensionItemView(item, state.extensionTab);
      const row = createElement("article", "extension-row extension-runtime-row");
      const visual = extensionVisual(item, view.visualKind);
      const main = createElement("div", "extension-row-main");
      const heading = createElement("div", "extension-row-heading");
      heading.append(createElement("strong", "", view.name));
      if (item.isDefault === true) heading.append(statusTag(t("默认"), "muted"));
      if (item.status) {
        heading.append(statusTag(
          t(extensionAvailabilityLabel(item.status)),
          extensionAvailabilityTone(item.status),
        ));
      }
      const meta = createElement("div", "extension-meta");
      const visibleMeta = view.meta.filter((label) => label !== (item.isDefault ? "默认" : "")
        && label !== (item.status ? extensionAvailabilityLabel(item.status) : ""));
      for (const label of visibleMeta) {
        const localized = label.startsWith("版本 ")
          ? tf("版本 {version}", { version: label.slice(3) })
          : label.startsWith("模型 ")
            ? tf("模型 {model}", { model: label.slice(3) })
            : label.startsWith("插件 ")
              ? tf("插件 {plugin}", { plugin: label.slice(3) })
              : t(label);
        meta.append(createElement("span", "", localized));
      }
      main.append(
        heading,
        createElement("p", "extension-description", t(view.description)),
      );
      if (visibleMeta.length) main.append(meta);
      if (["failed", "needs-auth", "unavailable"].includes(item.status)) {
        const notice = createElement("p", `extension-action-notice ${item.status === "failed" ? "danger-text" : "attention-text"}`,
          item.statusMessage || item.errorMessage || t(item.status === "needs-auth"
            ? "请在对应运行时完成授权后刷新。" : "请检查此运行时的连接与配置后重试。"));
        const retry = createElement("button", "ghost-button", t("刷新状态")); retry.type = "button";
        retry.addEventListener("click", () => elements.refreshButton.click());
        main.append(notice, retry);
      }
      row.append(visual, main);
      elements.list.append(row);
    }
  }

  function render() {
    renderToolbar();
    elements.list.replaceChildren();
    const filtered = filterAndLimitExtensions(currentItems(), state.extensionSearch);
    elements.summary.textContent = currentLoaded()
      ? tf(state.extensionLoading ? "{count} 项 · 刷新中" : "{count} 项", { count: filtered.total })
      : t(state.extensionLoading ? "正在加载" : "未加载");
    if (!filtered.items.length) {
      appendEmpty();
      return;
    }
    if (!isCodexExtensionSource(currentSource())) {
      renderRuntimeItems(filtered.items);
    } else {
      if (state.extensionTab === "plugins") renderPlugins(filtered.items);
      if (state.extensionTab === "skills") renderSkills(filtered.items);
      if (state.extensionTab === "apps") renderApps(filtered.items);
      if (state.extensionTab === "mcp") renderMcp(filtered.items);
      if (state.extensionTab === "hooks") renderHooks(filtered.items);
    }
    if (filtered.truncated) appendLimitNotice(filtered.total);
  }

  async function loadSources({ force = false } = {}) {
    if (state.extensionSourcesLoaded && !force) return;
    const payload = await requestJson("/extensions/sources");
    state.extensionSources = normalizeExtensionSources(payload);
    state.extensionSourcesLoaded = true;
    const nextSourceId = selectExtensionSourceId(
      state.extensionSources,
      state.extensionSourceId,
    );
    const sourceChanged = nextSourceId !== state.extensionSourceId;
    state.extensionSourceId = nextSourceId;
    if (sourceChanged) state.extensionLoaded = {};
    state.extensionTab = selectExtensionCategoryId(
      currentSource(),
      sourceChanged ? "" : state.extensionTab,
    );
    if (sourceChanged) {
      state.extensionSearch = "";
      elements.searchInput.value = "";
      cancelMcpOauthCallback();
      closeDialog();
    }
  }

  async function loadCodexCategory(force) {
    if (state.extensionTab === "plugins") {
      const params = new URLSearchParams();
      if (state.extensionWorkspacePath) {
        params.set("cwd", state.extensionWorkspacePath);
      }
      if (force) params.set("refresh", "true");
      const query = params.toString();
      const result = await requestJson(
        `/codex/extensions/plugins${query ? `?${query}` : ""}`,
      );
      state.extensionPlugins = result.items || [];
      state.extensionLoaded.plugins = true;
    } else if (state.extensionTab === "skills" || state.extensionTab === "hooks") {
      updateWorkspaceOptions();
      if (!state.extensionWorkspacePath) throw new Error(t("请先创建或选择工作区"));
      const query = encodeURIComponent(state.extensionWorkspacePath);
      const refresh = force ? "&refresh=true" : "";
      const result = state.extensionTab === "skills"
        ? await requestJson(`/codex/extensions/skills?cwd=${query}${refresh}`)
        : await requestJson(`/codex/extensions/hooks?cwd=${query}${refresh}`);
      if (state.extensionTab === "skills") {
        state.extensionSkills = result.items || [];
        state.extensionLoaded.skills = true;
      } else {
        state.extensionHooks = result.items || [];
        state.extensionLoaded.hooks = true;
      }
      state.extensionError = stringValue(result.errors?.[0]?.message);
    } else if (state.extensionTab === "apps") {
      const result = await requestJson(
        `/codex/extensions/apps${force ? "?refresh=true" : ""}`,
      );
      state.extensionApps = result.items || [];
      state.extensionAppsMeta = {
        supported: result.supported !== false,
        accountType: stringValue(result.accountType),
        emptyReason: stringValue(result.emptyReason),
      };
      state.extensionLoaded.apps = true;
    } else if (state.extensionTab === "mcp") {
      const result = await requestJson(
        force
          ? "/codex/extensions/mcp-servers/refresh"
          : "/codex/extensions/mcp-servers",
        force ? { method: "POST" } : undefined,
      );
      state.extensionMcpServers = result.items || [];
      state.extensionLoaded.mcp = true;
    }
  }

  async function loadRuntimeCategory(source, category, force) {
    const params = new URLSearchParams();
    if (category.requiresWorkspace && category.mode !== "unavailable") {
      updateWorkspaceOptions();
      if (!state.extensionWorkspacePath) {
        throw new Error(t("请先创建或选择工作区"));
      }
      params.set("cwd", state.extensionWorkspacePath);
    }
    if (force) params.set("refresh", "true");
    const query = params.toString();
    const result = await requestJson(
      `/extensions/sources/${encodeURIComponent(source.sourceId)}/${encodeURIComponent(category.id)}${query ? `?${query}` : ""}`,
    );
    extensionRuntimeLists().set(
      runtimeExtensionCacheKey(
        source,
        category.id,
        state.extensionWorkspacePath,
      ),
      {
        loaded: true,
        items: Array.isArray(result.items) ? result.items : [],
        truncated: result.truncated === true,
        mode: stringValue(result.mode) || category.mode,
        statusMessage: stringValue(result.statusMessage),
        errors: Array.isArray(result.errors) ? result.errors : [],
      },
    );
    state.extensionError = stringValue(result.errors?.[0]?.message);
  }

  async function loadCurrent({ force = false, reloadSources = false } = {}) {
    if (state.extensionLoading) return;
    state.extensionError = "";
    setLoading(true);
    const initialSourceId = state.extensionSourceId;
    try {
      await loadSources({ force: reloadSources });
      const source = currentSource();
      const category = currentCategory();
      if (!source || !category || (currentLoaded() && !force)) return;
      if (isCodexExtensionSource(source)) {
        await loadCodexCategory(force);
      } else {
        await loadRuntimeCategory(source, category, force);
      }
    } catch (error) {
      if (error?.code !== "extension_source_changed") state.extensionError = error instanceof Error ? error.message : t("加载扩展失败");
    } finally {
      setLoading(false);
      if (initialSourceId !== state.extensionSourceId) void loadCurrent();
    }
  }

  function invalidateAll() {
    state.extensionLoaded.plugins = false;
    state.extensionLoaded.skills = false;
    state.extensionLoaded.mcp = false;
    state.extensionLoaded.apps = false;
    state.extensionLoaded.hooks = false;
  }

  async function mutate(actionKey, operation) {
    if (state.extensionActionKey) return;
    state.extensionActionKey = actionKey;
    state.extensionError = "";
    render();
    try {
      await operation();
    } catch (error) {
      if (error?.code === "extension_source_changed") return;
      const message = error instanceof Error ? error.message : t("扩展操作失败");
      state.extensionError = message;
      notify(message, "risk");
    } finally {
      state.extensionActionKey = "";
      render();
    }
  }

  async function installPlugin(plugin) {
    await mutate(`install:${plugin.id}`, async () => {
      const result = await requestJson("/codex/extensions/plugins/install", {
        method: "POST",
        body: JSON.stringify({ pluginId: plugin.id }),
      });
      invalidateAll();
      notify(t((result.appsNeedingAuth || []).length
        ? "插件已安装，需要连接外部服务。"
        : "插件已安装。"));
      await loadCurrent({ force: true });
    });
  }

  async function uninstallPlugin(plugin) {
    const confirmed = await confirmAction({
      title: t("卸载插件"),
      message: tf("确定卸载“{name}”吗？", {
        name: plugin.displayName || plugin.name,
      }),
      confirmLabel: t("确认卸载"),
      cancelLabel: t("取消"),
      tone: "danger",
    });
    if (!confirmed) return;
    await mutate(`uninstall:${plugin.id}`, async () => {
      await requestJson(`/codex/extensions/plugins/${encodeURIComponent(plugin.id)}`, {
        method: "DELETE",
        body: JSON.stringify({ confirmation: plugin.name }),
      });
      invalidateAll();
      closeDialog();
      notify(t("插件已卸载。"));
      await loadCurrent({ force: true });
    });
  }

  function openExternal(url, failureMessage) {
    const parsed = (() => {
      try {
        return new URL(url, window.location.href);
      } catch {
        return null;
      }
    })();
    if (!parsed || !["http:", "https:"].includes(parsed.protocol)) {
      notify(failureMessage, "risk");
      return false;
    }
    const opened = window.open(parsed.toString(), "_blank");
    if (!opened) {
      notify(failureMessage, "risk");
      return false;
    }
    opened.opener = null;
    return true;
  }

  async function authorizeMcp(server) {
    if (state.extensionActionKey) return;
    cancelMcpOauthCallback();
    const generation = mcpAuthGeneration;
    let authWindow = null;
    // 同步预开窗口保留点击手势；被拦截时仍生成可由用户手动打开的链接。
    try { authWindow = window.open("about:blank", "_blank"); } catch { /* 使用页面上的授权链接。 */ }
    await mutate(`oauth:${server.name}`, async () => {
      try {
        const result = await requestJson(
          `/codex/extensions/mcp-servers/${encodeURIComponent(server.name)}/oauth`,
          { method: "POST" },
        );
        if (generation !== mcpAuthGeneration) { authWindow?.close?.(); return; }
        const url = new URL(result.authorizationUrl);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error(t("授权地址无效"));
        if (!stringValue(result.callbackSessionId) || result.manualCallbackRequired !== true) {
          throw new Error(t("Gateway 没有返回可用的 OAuth 回调会话"));
        }
        state.extensionMcpOauthPending = {
          serverName: server.name,
          callbackSessionId: result.callbackSessionId,
          authorizationUrl: url.toString(),
        };
        elements.oauthCallbackUrlInput.value = "";
        mcpAuthWindow = authWindow;
        closeDialog();
        render();
        try {
          if (authWindow && !authWindow.closed) {
            authWindow.opener = null;
            authWindow.location.replace(url.toString());
          } else authWindow = null;
        } catch {
          authWindow?.close?.();
          authWindow = null;
        }
        if (!authWindow) {
          // Electron 拒绝空白子窗口，但会把完整 HTTP(S) 地址交给系统浏览器。
          // Web 仍可能拦截此次异步打开，页面上的授权链接始终保留。
          try { window.open(url.toString(), "_blank", "noopener,noreferrer"); } catch { /* 等待手动打开链接。 */ }
        }
        mcpAuthWindow = authWindow;
        notify(t(authWindow
          ? "请在 10 分钟内完成授权，再返回提交完整地址。"
          : "请在浏览器中完成授权；若未打开，可点击下方授权链接。"), "attention");
      } catch (error) {
        authWindow?.close?.();
        throw error;
      }
    });
  }

  async function submitMcpOauthCallback() {
    const pending = state.extensionMcpOauthPending;
    if (!pending) return;
    const callbackUrl = elements.oauthCallbackUrlInput.value.trim();
    if (!callbackUrl) {
      notify(t("请粘贴授权完成后的完整地址。"), "risk");
      elements.oauthCallbackUrlInput.focus();
      return;
    }
    await mutate(`oauth-callback:${pending.serverName}`, async () => {
      await requestJson("/codex/extensions/mcp-oauth/callback", {
        method: "POST",
        body: JSON.stringify({
          callbackSessionId: pending.callbackSessionId,
          callbackUrl,
        }),
      });
      mcpAuthWindow?.close?.();
      mcpAuthWindow = null;
      state.extensionMcpOauthPending = null;
      elements.oauthCallbackUrlInput.value = "";
      state.extensionLoaded.mcp = false;
      notify(t("MCP OAuth 授权已完成。"), "ok");
      await loadCurrent({ force: true });
    });
  }

  function cancelMcpOauthCallback() {
    mcpAuthGeneration += 1;
    mcpAuthWindow?.close?.();
    mcpAuthWindow = null;
    state.extensionMcpOauthPending = null;
    elements.oauthCallbackUrlInput.value = "";
    render();
  }

  async function copyMcpAuthorizationLink() {
    const url = state.extensionMcpOauthPending?.authorizationUrl;
    if (!url) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
      else {
        // 局域网 HTTP 下 Clipboard API 可能不可用，保留点击触发的复制路径。
        const field = document.createElement("textarea");
        field.value = url;
        field.style.position = "fixed";
        field.style.opacity = "0";
        document.body.append(field);
        try { field.select(); if (!document.execCommand("copy")) throw new Error("copy_failed"); }
        finally { field.remove(); }
      }
      notify(t("授权链接已复制。"), "ok");
    } catch { notify(t("复制失败，请右键复制授权链接。"), "risk"); }
  }

  function detailSection(title, emptyText, children) {
    const section = createElement("section", "extension-detail-section");
    section.append(createElement("h3", "", title));
    if (!children.length) {
      section.append(createElement("p", "extension-description", emptyText));
    } else {
      const list = createElement("div", "extension-detail-list");
      list.append(...children);
      section.append(list);
    }
    return section;
  }

  function detailLine(title, description = "", action = null) {
    const row = createElement("div", "extension-detail-line");
    const main = createElement("div", "");
    main.append(createElement("strong", "", title));
    if (description) main.append(createElement("p", "", description));
    row.append(main);
    if (action) row.append(action);
    return row;
  }

  async function copyPrompt(prompt) {
    if (!navigator.clipboard?.writeText) {
      notify(t("当前浏览器不支持剪贴板。"), "risk");
      return;
    }
    try {
      await navigator.clipboard.writeText(prompt);
      notify(t("已复制默认提示词。"));
    } catch {
      notify(t("复制失败，请手动选择文本。"), "risk");
    }
  }

  function renderPluginDialog(plugin, apps, mcpServers) {
    dialogPluginDetail = plugin;
    elements.dialogTitle.textContent = plugin.displayName || plugin.name || t("插件详情");
    elements.dialogBody.replaceChildren();
    if (plugin.longDescription || plugin.description) {
      elements.dialogBody.append(
        createElement("p", "extension-dialog-description", plugin.longDescription || plugin.description),
      );
    }
    const skillLines = (plugin.skills || []).map((skill) => detailLine(
      skill.name,
      skill.description || t(skill.enabled ? "已启用" : "已停用"),
    ));
    const mcpLines = (plugin.mcpServers || []).map((name) => {
      const server = mcpServers.find((item) => item.name === name);
      const button = server?.authStatus === "notLoggedIn"
        ? actionButton(t("授权"), "dialog-mcp-oauth", server.name, "primary-button")
        : null;
      return detailLine(name, server ? extensionAuthStatusLabel(server.authStatus) : t("状态未知"), button);
    });
    const appLines = (plugin.apps || []).map((pluginApp) => {
      const app = apps.find((item) => item.id === pluginApp.id);
      let status = t("状态未知");
      let button = null;
      if (app) {
        status = t(!app.isEnabled ? "已停用" : app.isAccessible ? "已连接" : "未连接");
        if (app.isEnabled && !app.isAccessible && app.installUrl) {
          button = actionButton(t("连接"), "dialog-app-connect", app.id, "primary-button");
        }
      }
      const description = pluginApp.description
        ? `${pluginApp.description} · ${status}`
        : status;
      return detailLine(pluginApp.name, description, button);
    });
    const promptLines = (plugin.defaultPrompts || []).map((prompt, index) => {
      const button = actionButton(t("复制"), "dialog-prompt-copy", String(index));
      return detailLine(tf("提示词 {index}", { index: index + 1 }), prompt, button);
    });
    elements.dialogBody.append(
      ...[
        ["MCP Servers", mcpLines], ["Apps", appLines], ["Skills", skillLines], [t("默认提示词"), promptLines],
      ].filter(([, lines]) => lines.length).map(([title, lines]) => detailSection(title, "", lines)),
    );
    elements.dialogBody.dataset.pluginId = plugin.id;
  }

  async function openPluginDetail(plugin, trigger) {
    dialogReturnFocus = trigger || document.activeElement;
    state.extensionDialogPluginId = plugin.id;
    elements.dialog.classList.remove("hidden");
    elements.dialog.setAttribute("aria-hidden", "false");
    elements.dialogTitle.textContent = plugin.displayName || plugin.name || t("插件详情");
    elements.dialogBody.replaceChildren(createElement("p", "extension-description", t("正在加载插件详情...")));
    elements.dialogClose.focus();
    try {
      const [detailResult, appsResult, mcpResult] = await Promise.all([
        requestJson(`/codex/extensions/plugins/${encodeURIComponent(plugin.id)}`),
        requestJson("/codex/extensions/apps"),
        requestJson("/codex/extensions/mcp-servers"),
      ]);
      if (state.extensionDialogPluginId !== plugin.id) return;
      state.extensionApps = appsResult.items || [];
      state.extensionAppsMeta = {
        supported: appsResult.supported !== false,
        accountType: stringValue(appsResult.accountType),
        emptyReason: stringValue(appsResult.emptyReason),
      };
      state.extensionMcpServers = mcpResult.items || [];
      state.extensionLoaded.apps = true;
      state.extensionLoaded.mcp = true;
      renderPluginDialog(detailResult.plugin || plugin, state.extensionApps, state.extensionMcpServers);
    } catch (error) {
      elements.dialogBody.replaceChildren(
        createElement("p", "form-error", error instanceof Error ? error.message : t("加载插件详情失败")),
      );
    }
  }

  function closeDialog() {
    state.extensionDialogPluginId = "";
    dialogPluginDetail = null;
    elements.dialog.classList.add("hidden");
    elements.dialog.setAttribute("aria-hidden", "true");
    elements.dialogBody.replaceChildren();
    dialogReturnFocus?.focus?.();
    dialogReturnFocus = null;
  }

  function selectTab(tab, { focus = false } = {}) {
    const source = currentSource();
    if (!source?.categories?.some((category) => category.id === tab)) return;
    state.extensionTab = tab;
    state.extensionSearch = "";
    elements.searchInput.value = "";
    state.extensionError = "";
    if (extensionCategoryRequiresWorkspace(source, tab)) updateWorkspaceOptions();
    render();
    if (focus) {
      elements.tabs.querySelector(`[data-extension-tab="${tab}"]`)?.focus();
    }
    void loadCurrent();
  }

  elements.tabs.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("[data-extension-tab]")
      : null;
    if (button) selectTab(button.dataset.extensionTab || "plugins");
  });
  elements.tabs.addEventListener("keydown", (event) => {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    const buttons = [...elements.tabs.querySelectorAll("[data-extension-tab]")];
    const currentIndex = buttons.findIndex((button) => button.dataset.extensionTab === state.extensionTab);
    let nextIndex = currentIndex;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = buttons.length - 1;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % buttons.length;
    if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + buttons.length) % buttons.length;
    const nextTab = buttons[nextIndex]?.dataset.extensionTab;
    if (!nextTab) return;
    event.preventDefault();
    selectTab(nextTab, { focus: true });
  });
  function selectSource(sourceId) {
    if (state.extensionLoading) return;
    const nextSourceId = selectExtensionSourceId(
      state.extensionSources || [],
      sourceId,
    );
    if (!nextSourceId || nextSourceId === state.extensionSourceId) return;
    state.extensionSourceId = nextSourceId;
    window.clearTimeout(searchTimer);
    invalidateAll();
    state.extensionPlugins = []; state.extensionSkills = []; state.extensionApps = [];
    state.extensionMcpServers = []; state.extensionHooks = [];
    state.extensionTab = selectExtensionCategoryId(currentSource(), "");
    state.extensionSearch = "";
    elements.searchInput.value = "";
    state.extensionError = "";
    cancelMcpOauthCallback();
    closeDialog();
    updateWorkspaceOptions();
    render();
    void loadCurrent();
  }
  elements.searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.extensionSearch = elements.searchInput.value;
      render();
    }, 200);
  });
  elements.searchInput.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !elements.searchInput.value) return;
    event.preventDefault();
    window.clearTimeout(searchTimer);
    elements.searchInput.value = "";
    state.extensionSearch = "";
    render();
  });
  elements.workspaceSelect.addEventListener("change", () => {
    state.extensionWorkspacePath = elements.workspaceSelect.value;
    const source = currentSource();
    if (isCodexExtensionSource(source)) {
      state.extensionLoaded[state.extensionTab] = false;
    } else if (source) {
      extensionRuntimeLists().delete(runtimeExtensionCacheKey(
        source,
        state.extensionTab,
        state.extensionWorkspacePath,
      ));
    }
    void loadCurrent({ force: true });
  });
  elements.refreshButton.addEventListener("click", () => {
    if (isCodexExtensionSource(currentSource()) && state.extensionTab === "plugins") {
      state.extensionLoaded.apps = false;
    }
    void loadCurrent({ force: true, reloadSources: true });
  });
  elements.oauthCallbackSubmitButton.addEventListener("click", () => {
    void submitMcpOauthCallback();
  });
  elements.oauthCallbackCancelButton.addEventListener("click", () => {
    cancelMcpOauthCallback();
  });
  elements.oauthAuthorizationCopyButton.addEventListener("click", () => {
    void copyMcpAuthorizationLink();
  });
  elements.list.addEventListener("change", (event) => {
    const input = event.target instanceof HTMLInputElement
      ? event.target.closest("[data-extension-skill-id]")
      : null;
    if (!input) return;
    const skill = state.extensionSkills.find((item) => item.id === input.dataset.extensionSkillId);
    if (!skill) return;
    const enabled = input.checked;
    void mutate(`skill:${skill.id}`, async () => {
      const result = await requestJson(
        `/codex/extensions/skills/${encodeURIComponent(skill.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ cwd: state.extensionWorkspacePath, enabled }),
        },
      );
      state.extensionSkills = state.extensionSkills.map((item) =>
        item.id === skill.id ? result.skill : item);
      notify(t(enabled ? "Skill 已启用。" : "Skill 已停用。"));
    });
  });
  elements.list.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("[data-extension-action]")
      : null;
    if (!button || state.extensionActionKey) return;
    const key = button.dataset.extensionKey || "";
    const action = button.dataset.extensionAction;
    if (action === "app-connect") {
      const app = state.extensionApps.find((item) => item.id === key);
      if (app?.installUrl && openExternal(app.installUrl, t("打开连接页面失败。"))) {
        notify(t("连接页面已打开，完成后请返回刷新。"));
      }
      return;
    }
    if (action === "mcp-oauth") {
      const server = state.extensionMcpServers.find((item) => item.name === key);
      if (server) void authorizeMcp(server);
      return;
    }
    const plugin = state.extensionPlugins.find((item) => item.id === key);
    if (!plugin) return;
    if (action === "plugin-detail") void openPluginDetail(plugin, button);
    if (action === "plugin-install") void installPlugin(plugin);
    if (action === "plugin-uninstall") void uninstallPlugin(plugin);
  });
  elements.dialogBody.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("[data-extension-action]")
      : null;
    if (!button) return;
    const action = button.dataset.extensionAction;
    const key = button.dataset.extensionKey || "";
    if (action === "dialog-app-connect") {
      const app = state.extensionApps.find((item) => item.id === key);
      if (app?.installUrl && openExternal(app.installUrl, t("打开连接页面失败。"))) {
        notify(t("连接页面已打开，完成后请返回刷新。"));
      }
    }
    if (action === "dialog-mcp-oauth") {
      const server = state.extensionMcpServers.find((item) => item.name === key);
      if (server) void authorizeMcp(server);
    }
    if (action === "dialog-prompt-copy") {
      const prompt = dialogPluginDetail?.defaultPrompts?.[Number(key)];
      if (prompt) void copyPrompt(prompt);
    }
  });
  elements.dialogClose.addEventListener("click", closeDialog);
  elements.dialog.addEventListener("click", (event) => {
    if (event.target === elements.dialog) closeDialog();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !elements.dialog.classList.contains("hidden")) closeDialog();
  });

  updateWorkspaceOptions();
  render();

  return {
    load: loadCurrent,
    refresh: () => loadCurrent({ force: true, reloadSources: true }),
    syncWorkspaces: updateWorkspaceOptions,
    // 语言切换复用现有内存状态，不重新请求扩展、Apps 或 MCP 数据。
    render() {
      updateWorkspaceOptions();
      render();
      if (dialogPluginDetail && !elements.dialog.classList.contains("hidden")) {
        renderPluginDialog(dialogPluginDetail, state.extensionApps, state.extensionMcpServers);
      }
    },
    reset() {
      mcpAuthGeneration += 1;
      invalidateAll();
      state.extensionPlugins = [];
      state.extensionSkills = [];
      state.extensionMcpServers = [];
      state.extensionApps = [];
      state.extensionHooks = [];
      state.extensionSources = [];
      state.extensionSourcesLoaded = false;
      state.extensionSourceId = "";
      extensionRuntimeLists().clear();
      state.extensionAppsMeta = {
        supported: true,
        accountType: "",
        emptyReason: "",
      };
      mcpAuthWindow?.close?.();
      mcpAuthWindow = null;
      state.extensionMcpOauthPending = null;
      elements.oauthCallbackUrlInput.value = "";
      state.extensionError = "";
      closeDialog();
      render();
    },
  };
}

// 保留旧导出名，避免缓存中的 Console shell 在滚动升级期间加载失败。
export const createCodexExtensionController = createExtensionCenterController;
