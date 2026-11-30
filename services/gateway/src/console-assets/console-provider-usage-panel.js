import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  providerUsagePanelPresentation,
} from "./console-provider-usage.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const CACHE_TTL_MS = 15_000;

export function createProviderUsagePanelController({
  state,
  requestJson,
  now = () => Date.now(),
  render = renderProviderUsagePanel,
  documentRef = globalThis.document,
}) {
  if (!(state.providerUsageById instanceof Map)) {
    state.providerUsageById = new Map();
  }
  let activeProviderId = "";
  let activeTarget = null;

  async function show(provider, target, options = {}) {
    if (!provider?.id || !target) return;
    activeProviderId = provider.id;
    activeTarget = target;
    const requestId = ++state.providerUsageRequestId;
    const timestamp = now();

    if (provider.enabled !== true) {
      render(target, providerUsagePanelPresentation({
        kind: "unsupported",
        providerId: provider.id,
        providerName: provider.displayName,
        reason: "disabled",
        fetchedAt: new Date(timestamp).toISOString(),
      }, { now: timestamp }));
      return;
    }

    const cached = state.providerUsageById.get(provider.id);
    if (!options.refresh && cached?.snapshot && cached.loadedAt + CACHE_TTL_MS > timestamp) {
      render(target, providerUsagePanelPresentation(cached.snapshot, { now: timestamp }));
      return;
    }

    render(target, {
      state: "loading",
      providerName: provider.displayName || "Provider",
      status: t("正在读取"),
      summary: "",
      meta: "",
      message: t("正在读取额度与周期"),
      rows: [],
      progressPercent: null,
      stale: false,
      fetchedAt: null,
    });

    const path = `/providers/${encodeURIComponent(provider.id)}/usage${
      options.refresh ? "?refresh=true" : ""
    }`;
    try {
      const snapshot = await requestJson(path);
      if (
        requestId !== state.providerUsageRequestId
        || activeProviderId !== provider.id
        || activeTarget !== target
      ) {
        return;
      }
      state.providerUsageById.set(provider.id, {
        snapshot,
        loadedAt: now(),
      });
      render(target, providerUsagePanelPresentation(snapshot, { now: now() }));
    } catch (error) {
      if (
        requestId !== state.providerUsageRequestId
        || activeProviderId !== provider.id
        || activeTarget !== target
      ) {
        return;
      }
      render(target, {
        state: "error",
        providerName: provider.displayName || "Provider",
        status: t("读取失败"),
        summary: "",
        meta: "",
        message: t("暂时无法读取额度信息"),
        rows: [],
        progressPercent: null,
        stale: false,
        fetchedAt: null,
      });
    }
  }

  function create(provider) {
    if (!documentRef) return null;
    const section = documentRef.createElement("section");
    section.className = "provider-usage-panel";
    section.dataset.role = "providerUsagePanel";
    section.dataset.state = "loading";

    const header = documentRef.createElement("header");
    header.className = "provider-usage-panel-head";
    const heading = documentRef.createElement("div");
    const title = documentRef.createElement("strong");
    title.textContent = provider.displayName || "Provider";
    const subtitle = documentRef.createElement("span");
    subtitle.className = "provider-usage-subtitle";
    subtitle.textContent = t("额度与周期");
    heading.append(title, subtitle);

    const actions = documentRef.createElement("div");
    actions.className = "provider-usage-panel-actions";
    const status = documentRef.createElement("span");
    status.dataset.role = "providerUsageStatus";
    status.className = "provider-usage-panel-status";
    const refreshButton = documentRef.createElement("button");
    refreshButton.type = "button";
    refreshButton.className = "ghost-button provider-usage-refresh";
    refreshButton.textContent = t("刷新额度");
    refreshButton.addEventListener("click", () => {
      void show(provider, section, { refresh: true });
    });
    actions.append(status, refreshButton);
    header.append(heading, actions);

    const body = documentRef.createElement("div");
    body.className = "provider-usage-panel-body";
    body.dataset.role = "providerUsageBody";
    body.setAttribute("aria-live", "polite");
    section.append(header, body);
    void show(provider, section);
    return section;
  }

  function invalidate(providerId) {
    state.providerUsageById.delete(providerId);
  }

  function hide() {
    activeProviderId = "";
    activeTarget = null;
    state.providerUsageRequestId += 1;
  }

  return { create, hide, invalidate, show };
}

export function renderProviderUsagePanel(target, view) {
  if (!target?.querySelector) return;
  const documentRef = target.ownerDocument || globalThis.document;
  if (!documentRef) return;
  target.dataset.state = view.state;
  const status = target.querySelector('[data-role="providerUsageStatus"]');
  if (status) {
    status.textContent = view.status || "";
    status.classList.toggle("is-stale", view.stale === true);
  }
  const body = target.querySelector('[data-role="providerUsageBody"]');
  if (!body) return;
  body.replaceChildren();

  if (view.summary || view.meta) {
    const summary = documentRef.createElement("div");
    summary.className = "provider-usage-summary";
    const strong = documentRef.createElement("strong");
    strong.textContent = view.summary || view.providerName || "Provider";
    const meta = documentRef.createElement("span");
    meta.textContent = view.meta || "";
    summary.append(strong, meta);
    body.append(summary);
  }

  if (Array.isArray(view.rows) && view.rows.length > 0) {
    const rows = documentRef.createElement("div");
    rows.className = "provider-usage-rows";
    for (const item of view.rows) {
      const row = documentRef.createElement("div");
      row.className = "provider-usage-row";
      const copy = documentRef.createElement("div");
      const label = documentRef.createElement("span");
      label.textContent = item.label || "";
      const value = documentRef.createElement("strong");
      value.textContent = item.value || "--";
      copy.append(label, value);
      row.append(copy);
      if (item.detail) {
        const detail = documentRef.createElement("small");
        detail.textContent = item.detail;
        row.append(detail);
      }
      if (Number.isFinite(item.progressPercent)) {
        row.append(createProgress(documentRef, item.progressPercent));
      }
      rows.append(row);
    }
    body.append(rows);
  }

  if (Number.isFinite(view.progressPercent)) {
    body.append(createProgress(documentRef, view.progressPercent));
  }
  if (view.message) {
    const message = documentRef.createElement("p");
    message.className = "provider-usage-panel-message";
    message.textContent = view.message;
    body.append(message);
  }
}

function createProgress(documentRef, value) {
  const progress = documentRef.createElement("div");
  progress.className = "provider-usage-panel-progress";
  progress.setAttribute("role", "progressbar");
  progress.setAttribute("aria-valuemin", "0");
  progress.setAttribute("aria-valuemax", "100");
  progress.setAttribute("aria-valuenow", String(Math.round(value)));
  const bar = documentRef.createElement("span");
  bar.style.width = `${Math.min(100, Math.max(0, value))}%`;
  progress.append(bar);
  return progress;
}
