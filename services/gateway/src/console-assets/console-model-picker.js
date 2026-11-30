import { providerIconDescriptor, resolveModelBrandKey } from "./console-provider-icon.js";

const MODEL_COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export const MODEL_PICKER_PAGE_SIZE = 60;
export const MODEL_PICKER_SEARCH_THRESHOLD = 12;
const identity = (value) => String(value ?? "");
const defaultTranslate = (text) => text;
let pickerSequence = 0;

const SHORT_EFFORT_LABELS = Object.freeze({
  none: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
  ultra: "Ultra",
});

export function formatShortEffortLabel(value, fallback = "") {
  const key = String(value || "").trim().toLowerCase();
  if (!key) return fallback;
  return SHORT_EFFORT_LABELS[key] || fallback || String(value).trim();
}

// 不拼接分隔符：配置 ID 和模型 ID 中都可能包含斜杠等字符。
export function modelPickerValueKey(value = {}) {
  return JSON.stringify([identity(value.providerConfigId), identity(value.modelId)]);
}

function resolveOptionBrandKey(modelId, modelLabel, providerType) {
  const fromModel = resolveModelBrandKey(`${modelId || ""} ${modelLabel || ""}`);
  if (fromModel) return fromModel;
  const p = String(providerType || "").toLowerCase();
  if (p === "claude-code") return "anthropic";
  if (p === "deepseek-harness") return "deepseek";
  if (p === "codex") return "openai";
  if (p === "antigravity") return "google";
  return "";
}

/**
 * catalog: Provider[] | { providers: Provider[] }
 * Provider: { providerConfigId, label, models: Array<{ id, label }> }
 * current: { providerConfigId, modelId, providerLabel?, modelLabel? } | null
 * 调用方先筛选可用配置；这里不按 provider 类型合并、不代替业务选择配置。
 */
export function buildModelPickerGroups(catalog = [], current = null, { t = defaultTranslate } = {}) {
  const providers = Array.isArray(catalog) ? catalog : catalog?.providers || [];
  const groups = [];
  const byConfig = new Map();
  const currentKey = current ? modelPickerValueKey(current) : null;
  function option(providerConfigId, modelId, label, providerLabel, outsideCatalog = false, meta = {}) {
    const key = modelPickerValueKey({ providerConfigId, modelId });
    return {
      key, providerConfigId, modelId, label, outsideCatalog,
      selected: key === currentKey,
      brandKey: resolveOptionBrandKey(modelId, label, meta.providerType),
      defaultEffort: identity(meta.defaultEffort),
      supportsReasoning: Boolean(meta.supportsReasoning),
      supportsFast: Boolean(meta.supportsFast),
      searchText: `${providerLabel} ${providerConfigId} ${label} ${modelId}`.toLocaleLowerCase(),
    };
  }
  for (const provider of providers) {
    const providerConfigId = identity(provider?.providerConfigId);
    if (!providerConfigId || byConfig.has(providerConfigId)) continue;
    const label = identity(provider.label || providerConfigId);
    const providerType = identity(provider.provider);
    const seen = new Set([""]);
    const models = [];
    for (const model of Array.isArray(provider.models) ? provider.models : []) {
      const modelId = identity(model?.id);
      if (seen.has(modelId)) continue;
      seen.add(modelId);
      const supported = !["unsupported", "unknown"].includes(model?.reasoning?.status)
        && Array.isArray(model?.supportedReasoningEfforts)
        && model.supportedReasoningEfforts.length > 0;
      const supportsFast = Array.isArray(model?.supportedServiceTiers)
        && model.supportedServiceTiers.some((tier) => String(tier) === "fast");
      const defaultEffort = supported ? identity(model?.reasoning?.defaultEffort) : "";
      models.push(option(providerConfigId, modelId, identity(model.label || modelId), label, false, {
        providerType,
        defaultEffort,
        supportsReasoning: supported,
        supportsFast,
      }));
    }
    models.sort((a, b) => MODEL_COLLATOR.compare(a.label, b.label));
    if (provider.defaultModelSource === "runtime-default" && (provider.capabilities?.runtimeConfig?.model === false || models.length === 0)) {
      // 空模型 ID 表示只选 Provider，让 CLI 保留自己的默认设置。
      models.unshift(option(providerConfigId, "", t("由 Provider 决定"), label, false, { providerType }));
    }
    const group = {
      providerConfigId, label, providerType,
      options: models,
    };
    groups.push(group);
    byConfig.set(providerConfigId, group);
  }
  const currentConfigId = identity(current?.providerConfigId);
  if (currentConfigId) {
    let group = byConfig.get(currentConfigId);
    if (!group) {
      const label = identity(current.providerLabel || currentConfigId);
      group = {
        providerConfigId: currentConfigId, label, providerType: "",
        options: [],
      };
      groups.push(group);
    }
    if (identity(current.modelId) && !group.options.some((item) => item.key === currentKey)) {
      // 目录更新不能悄悄清掉已有手工型号，放在组首避免落到分页尾部。
      group.options.unshift(option(currentConfigId, identity(current.modelId),
        identity(current.modelLabel || current.modelId), group.label, true, { providerType: group.providerType }));
    }
  }
  return groups;
}

/**
 * 先跨全部配置搜索，再按选项总数分页；组标题不占 60 条预算。
 * expanded 为 null 时全部展开；传入配置 ID 集合时，未展开的组只保留标题，不计入预算。
 * 搜索词非空时忽略折叠，直接展开所有有匹配的组，便于快速定位型号。
 */
export function filterModelPickerGroups(groups = [], query = "", limit = MODEL_PICKER_PAGE_SIZE, expanded = null) {
  const terms = String(query).trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const budget = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : MODEL_PICKER_PAGE_SIZE;
  const visible = [];
  let total = 0;
  let visibleCount = 0;
  for (const group of groups) {
    const collapsed = !terms.length && expanded && !expanded.has(group.providerConfigId);
    if (collapsed) {
      visible.push({ ...group, options: [], collapsed: true, optionCount: group.options.length });
      continue;
    }
    const options = [];
    let matched = 0;
    for (const item of group.options) {
      if (!terms.every((term) => item.searchText.includes(term))) continue;
      matched += 1;
      if (collapsed) continue;
      total += 1;
      if (visibleCount < budget) {
        options.push(item);
        visibleCount += 1;
      }
    }
    if (matched) {
      visible.push({ ...group, options, collapsed: Boolean(collapsed), optionCount: matched });
    }
  }
  return { groups: visible, total, visibleCount, hasMore: visibleCount < total };
}

function isDarkDocument(documentRef) {
  return documentRef?.documentElement?.dataset?.resolvedTheme === "dark";
}

const BOLT_SVG_PATH = "M13.2 2.6 5.4 13.1a.7.7 0 0 0 .56 1.12h4.84l-1.1 7.1c-.1.62.7.95 1.07.44l7.8-10.5a.7.7 0 0 0-.56-1.12h-4.84l1.1-7.1c.1-.62-.7-.95-1.07-.44Z";

export function createBoltIconNode(documentRef, className = "console-picker-bolt-icon") {
  if (typeof documentRef?.createElementNS === "function") {
    const svg = documentRef.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = documentRef.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", BOLT_SVG_PATH);
    svg.append(path);
    return svg;
  }
  const fallback = documentRef.createElement("span");
  fallback.className = className;
  fallback.setAttribute("aria-hidden", "true");
  fallback.textContent = "Fast";
  return fallback;
}

function createBrandIconNode(documentRef, brandKey, isSelected = false) {
  const descriptor = providerIconDescriptor(brandKey);
  if (descriptor) {
    const img = documentRef.createElement("img");
    img.className = `console-model-picker-brand-icon${isSelected ? " is-selected" : ""}`;
    img.src = descriptor.src;
    img.width = 16;
    img.height = 16;
    img.alt = "";
    img.setAttribute("aria-hidden", "true");
    img.draggable = false;
    if (descriptor.darkFilter && isDarkDocument(documentRef)) {
      img.style.filter = descriptor.darkFilter;
    }
    return img;
  }
  const dot = documentRef.createElement("span");
  dot.className = `console-model-picker-brand-fallback${isSelected ? " is-selected" : ""}`;
  dot.setAttribute("aria-hidden", "true");
  dot.textContent = "✦";
  return dot;
}

/**
 * createModelPicker({
 *   anchor, popover, getCatalog, getSelection, onSelect, t?, bindAnchor?, onClose?,
 *   unified?, expandSelectedGroup?, keepOpenOnSelect?,
 *   getReasoning?, onSelectReasoning?, onToggleFast?
 * })
 *
 * unified=true 启用一体化「模型单列 + 底部推理等级渐变滑块」视觉模式；
 * 未开启时保持原有精简契约，确保既有行为与单测零回归。
 */
export function createModelPicker({
  anchor,
  popover,
  getCatalog,
  getSelection,
  onSelect,
  t = defaultTranslate,
  bindAnchor = true,
  onClose = null,
  unified = false,
  expandSelectedGroup = false,
  keepOpenOnSelect = false,
  getReasoning = null,
  onSelectReasoning = null,
  onToggleFast = null,
}) {
  const document = anchor.ownerDocument;
  const window = document.defaultView;
  const id = popover.id || `console-model-picker-${++pickerSequence}`;
  const savedAnchor = new Map(["aria-haspopup", "aria-controls", "aria-expanded"].map((name) => [name, anchor.getAttribute(name)]));
  const savedPopover = new Map(["id", "role", "aria-label", "style"].map((name) => [name, popover.getAttribute(name)]));
  const hadClass = popover.classList.contains("console-model-picker");
  const hadUnifiedClass = popover.classList.contains("is-unified");
  let opened = false;
  let destroyed = false;
  let groups = [];
  let query = "";
  let limit = MODEL_PICKER_PAGE_SIZE;
  let buttons = [];
  let activeIndex = -1;
  // 多个配置打开时默认折叠，传入 expandSelectedGroup=true 时自动展开当前配置。
  const expanded = new Set();
  let single = false;
  let search;
  let list;
  let more;
  let status;
  let reasoningPanel;
  let effortDrag = null;

  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  popover.id = id;
  popover.classList.add("console-model-picker");
  if (unified) popover.classList.add("is-unified");
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", t("选择模型"));
  popover.hidden = true;
  anchor.setAttribute("aria-haspopup", "dialog");
  anchor.setAttribute("aria-controls", id);
  anchor.setAttribute("aria-expanded", "false");

  function focusOption(index) {
    if (!buttons.length) return;
    activeIndex = Math.max(0, Math.min(buttons.length - 1, index));
    const button = buttons[activeIndex];
    button.focus({ preventScroll: true });
    // 仅滚动内部列表，避免 scrollIntoView 推动任务抽屉并触发浮层关闭。
    const top = button.offsetTop;
    const bottom = top + button.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  function currentReasoningState() {
    if (typeof getReasoning !== "function") return null;
    return getReasoning() || null;
  }

  function shouldStayOpenAfterSelect() {
    if (!keepOpenOnSelect) return false;
    const rs = currentReasoningState();
    return Boolean(rs && ((rs.options?.length || 0) > 0 || rs.showSpeed));
  }

  function choose(item) {
    if (keepOpenOnSelect) {
      onSelect({ providerConfigId: item.providerConfigId, modelId: item.modelId });
      // onSelect 会同步或异步刷新目录与能力；若新模型支持推理/快速模式则保持展开方便顺手调节。
      if (opened && shouldStayOpenAfterSelect()) {
        render();
      } else if (opened) {
        close(true, "select");
      }
      return;
    }
    close(true, "select");
    onSelect({ providerConfigId: item.providerConfigId, modelId: item.modelId });
  }

  function toggleGroup(providerConfigId) {
    if (expanded.has(providerConfigId)) expanded.delete(providerConfigId);
    else expanded.add(providerConfigId);
    limit = MODEL_PICKER_PAGE_SIZE;
    renderResults();
    // 展开/收起后焦点仍停在同一组标题，便于连续浏览配置。
    focusOption(Math.max(0, buttons.findIndex((button) => button.dataset.groupId === providerConfigId)));
  }

  function effortProgress(index, count) {
    return count <= 1 ? 0.5 : index / (count - 1);
  }

  function setCssVar(node, name, value) {
    if (typeof node.style.setProperty === "function") node.style.setProperty(name, value);
    else node.style[name] = value;
  }

  function renderReasoningPanel() {
    if (!reasoningPanel) return;
    const rs = currentReasoningState();
    const options = Array.isArray(rs?.options) ? rs.options : [];
    const showSpeed = Boolean(rs?.showSpeed);
    const hasReasoning = options.length > 0;
    if (!rs || (!hasReasoning && !showSpeed)) {
      reasoningPanel.hidden = true;
      reasoningPanel.replaceChildren();
      return;
    }
    reasoningPanel.hidden = false;
    const disabled = Boolean(rs.disabled);
    const currentValue = String(rs.value ?? "");
    const fastEnabled = Boolean(rs.fastEnabled);
    const currentOption = options.find((opt) => opt.value === currentValue);
    const currentIndex = Math.max(0, options.findIndex((opt) => opt.value === currentValue));
    const isUnset = hasReasoning && !currentOption;
    const isUltra = currentValue === "ultra";

    reasoningPanel.classList.toggle("is-ultra", isUltra);
    reasoningPanel.classList.toggle("is-fast", fastEnabled);
    reasoningPanel.classList.toggle("is-disabled", disabled);

    const header = element("div", "console-model-picker-reasoning-header");
    const title = element("span", "console-model-picker-reasoning-title", t(hasReasoning ? "推理等级" : "响应速度"));
    const right = element("div", "console-model-picker-reasoning-right");

    if (showSpeed && typeof onToggleFast === "function") {
      const fastBtn = element("button", `console-model-picker-fast-chip${fastEnabled ? " is-active" : ""}`);
      fastBtn.type = "button";
      fastBtn.disabled = disabled;
      fastBtn.setAttribute("aria-pressed", String(fastEnabled));
      fastBtn.title = `${t("快速")} · ${t("响应更快，用量更高")}`;
      const fastText = element("span", "", "Fast");
      fastBtn.append(createBoltIconNode(document), fastText);
      fastBtn.addEventListener("click", () => {
        if (!disabled) onToggleFast(!fastEnabled);
      });
      right.append(fastBtn);
    }

    const valueBadge = element(
      "span",
      `console-model-picker-reasoning-value${isUltra ? " is-ultra" : ""}`,
      hasReasoning
        ? (currentOption ? formatShortEffortLabel(currentOption.value, currentOption.label) : t("默认"))
        : (fastEnabled ? t("快速") : t("标准")),
    );
    right.append(valueBadge);
    header.append(title, right);

    if (!hasReasoning) {
      reasoningPanel.replaceChildren(header);
      return;
    }

    const track = element("div", "console-model-picker-effort-track");
    track.setAttribute("role", "radiogroup");
    track.setAttribute("aria-label", t("推理等级"));
    track.classList.toggle("is-fast", fastEnabled);
    track.classList.toggle("is-ultra", isUltra);
    track.classList.toggle("is-unset", isUnset);
    track.classList.toggle("is-dense", options.length >= 7);

    const fill = element("span", "console-model-picker-effort-fill");
    fill.setAttribute("aria-hidden", "true");
    const stops = element("span", "console-model-picker-effort-stops");
    const thumb = element("span", "console-model-picker-effort-thumb");
    thumb.setAttribute("aria-hidden", "true");

    const applyVisual = (progress, previewIndex = null) => {
      setCssVar(track, "--effort-progress", String(progress));
      const activeIdx = previewIndex ?? (isUnset ? -1 : currentIndex);
      for (const node of stops.children) {
        node.classList.toggle("is-filled", activeIdx >= 0 && Number(node.dataset.effortIndex) <= activeIdx);
      }
      const previewOpt = previewIndex === null ? currentOption : options[previewIndex];
      const nextVal = previewOpt?.value ?? currentValue;
      const ultraNow = nextVal === "ultra";
      track.classList.toggle("is-ultra", ultraNow);
      reasoningPanel.classList.toggle("is-ultra", ultraNow);
      valueBadge.classList.toggle("is-ultra", ultraNow);
      if (previewOpt) {
        valueBadge.textContent = formatShortEffortLabel(previewOpt.value, previewOpt.label);
      }
    };

    options.forEach((opt, index) => {
      const selected = opt.value === currentValue;
      const stopBtn = element("button", "console-model-picker-effort-stop");
      stopBtn.type = "button";
      stopBtn.setAttribute("role", "radio");
      stopBtn.setAttribute("aria-checked", String(selected));
      stopBtn.disabled = disabled || Boolean(opt.disabled);
      stopBtn.tabIndex = selected || (isUnset && index === 0) ? 0 : -1;
      stopBtn.dataset.effortIndex = String(index);
      stopBtn.dataset.effortValue = opt.value;
      const labelText = opt.subtitle ? `${opt.label} · ${opt.subtitle}` : opt.label;
      stopBtn.setAttribute("aria-label", labelText);
      stopBtn.title = labelText;
      setCssVar(stopBtn, "--stop-progress", String(effortProgress(index, options.length)));
      stopBtn.append(element("span", "console-model-picker-effort-dot"));
      stopBtn.addEventListener("click", (event) => {
        if (event.detail > 0) return;
        if (!disabled && !opt.disabled) onSelectReasoning?.(opt.value);
      });
      stops.append(stopBtn);
    });

    const pointerPosition = (event) => {
      const rect = track.getBoundingClientRect();
      const inset = 18;
      const usable = Math.max(1, rect.width - inset * 2);
      const progress = Math.min(1, Math.max(0, (event.clientX - rect.left - inset) / usable));
      const index = options.length <= 1 ? 0 : Math.round(progress * (options.length - 1));
      return { progress, index };
    };

    track.addEventListener("pointerdown", (event) => {
      if (disabled || event.button !== 0 || options.length <= 0) return;
      event.preventDefault();
      const pos = pointerPosition(event);
      effortDrag = { pointerId: event.pointerId, index: pos.index };
      track.setPointerCapture?.(event.pointerId);
      track.classList.add("is-dragging");
      track.classList.remove("is-unset");
      applyVisual(pos.progress, pos.index);
    });

    track.addEventListener("pointermove", (event) => {
      if (!effortDrag || event.pointerId !== effortDrag.pointerId) return;
      const pos = pointerPosition(event);
      effortDrag.index = pos.index;
      applyVisual(pos.progress, pos.index);
    });

    const finishDrag = (event, commit) => {
      if (!effortDrag || event.pointerId !== effortDrag.pointerId) return;
      const { index } = effortDrag;
      effortDrag = null;
      track.releasePointerCapture?.(event.pointerId);
      track.classList.remove("is-dragging");
      const target = options[index];
      if (commit && target && !target.disabled && target.value !== currentValue) {
        applyVisual(effortProgress(index, options.length), index);
        onSelectReasoning?.(target.value);
      } else {
        applyVisual(effortProgress(currentIndex, options.length));
        track.classList.toggle("is-unset", isUnset);
      }
    };

    track.addEventListener("pointerup", (event) => finishDrag(event, true));
    track.addEventListener("pointercancel", (event) => finishDrag(event, false));

    track.addEventListener("keydown", (event) => {
      if (disabled || options.length === 0) return;
      const currentStop = event.target?.closest?.('[role="radio"]');
      const idx = currentStop ? Number(currentStop.dataset.effortIndex) : currentIndex;
      let next = null;
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (idx - 1 + options.length) % options.length;
      else if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (idx + 1) % options.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = options.length - 1;
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      const target = options[next];
      stops.children[next]?.focus({ preventScroll: true });
      if (target && !target.disabled && target.value !== currentValue) {
        onSelectReasoning?.(target.value);
      }
    });

    track.append(fill, stops, thumb);
    applyVisual(effortProgress(currentIndex, options.length));
    reasoningPanel.replaceChildren(header, track);
  }

  function renderResults() {
    const page = filterModelPickerGroups(groups, query, limit, single ? null : expanded);
    const rs = unified ? currentReasoningState() : null;
    const selectedEffortShort = rs && rs.options?.length > 0 && rs.value
      ? formatShortEffortLabel(rs.value)
      : "";
    const fragment = document.createDocumentFragment();
    buttons = [];
    activeIndex = -1;
    for (const group of page.groups) {
      const section = element("div", "console-model-picker-group");
      section.setAttribute("role", "group");
      const headingId = `${id}-group-${buttons.length}`;
      section.setAttribute("aria-labelledby", headingId);
      if (single) {
        // 只有一个配置时无需折叠，标题仅作说明（一体化模式保持视觉极简，仅用于无障碍或小标）。
        const heading = element("div", "console-model-picker-heading", group.label);
        heading.id = headingId;
        section.append(heading);
      } else {
        const heading = element("button", "console-model-picker-heading console-model-picker-group-toggle");
        heading.type = "button";
        heading.id = headingId;
        heading.tabIndex = -1;
        heading.dataset.groupId = group.providerConfigId;
        heading.setAttribute("aria-expanded", String(!group.collapsed));
        const title = element("span", "console-model-picker-group-label", group.label);
        const count = element("span", "console-model-picker-group-count", String(group.optionCount));
        const chevron = element("span", "console-model-picker-group-chevron", "›");
        chevron.setAttribute("aria-hidden", "true");
        heading.append(title, count, chevron);
        const index = buttons.length;
        heading.addEventListener("focus", () => { activeIndex = index; });
        heading.addEventListener("click", () => toggleGroup(group.providerConfigId));
        buttons.push(heading);
        section.append(heading);
      }
      for (const item of group.options) {
        const button = element("button", "console-model-picker-option");
        button.type = "button";
        button.tabIndex = -1;
        button.dataset.valueKey = item.key;
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", String(item.selected));
        if (unified) {
          button.append(createBrandIconNode(document, item.brandKey, item.selected));
        }
        const label = element("span", "console-model-picker-label", item.label);
        button.append(label);
        if (unified) {
          const effortShort = item.selected
            ? (selectedEffortShort || (item.defaultEffort ? formatShortEffortLabel(item.defaultEffort) : ""))
            : (item.defaultEffort ? formatShortEffortLabel(item.defaultEffort) : "");
          if (effortShort) {
            const effortTag = element(
              "span",
              `console-model-picker-effort-tag${item.selected ? " is-selected" : ""}${item.selected && rs?.value === "ultra" ? " is-ultra" : ""}`,
              effortShort,
            );
            button.append(effortTag);
          }
          if (item.supportsFast || (item.selected && rs?.fastEnabled)) {
            const activeFast = Boolean(item.selected && rs?.fastEnabled);
            const fastBadge = element(
              "span",
              `console-model-picker-fast-badge${activeFast ? " is-active" : ""}`,
            );
            fastBadge.title = "Fast";
            fastBadge.setAttribute("aria-hidden", "true");
            fastBadge.append(createBoltIconNode(document));
            if (activeFast) {
              fastBadge.append(element("span", "", "Fast"));
            }
            button.append(fastBadge);
          }
        } else if (item.selected) {
          const check = element("span", "console-model-picker-check", "✓");
          check.setAttribute("aria-hidden", "true");
          button.append(check);
        }
        const index = buttons.length;
        button.addEventListener("focus", () => { activeIndex = index; });
        button.addEventListener("click", () => choose(item));
        buttons.push(button);
        section.append(button);
      }
      fragment.append(section);
    }
    list.replaceChildren(fragment);
    more.hidden = !page.hasMore;
    status.textContent = page.total ? (unified && !page.hasMore ? "" : `${t("已显示")} ${page.visibleCount} / ${page.total}`)
      : page.groups.length ? "" : t("没有匹配的模型");
    status.hidden = !status.textContent;
  }

  function render() {
    if (destroyed || !opened) return;
    const previousKey = document.activeElement?.dataset?.valueKey;
    const searchFocused = document.activeElement === search;
    const currentSelection = getSelection();
    groups = buildModelPickerGroups(getCatalog(), currentSelection, { t });
    single = groups.length <= 1;
    limit = MODEL_PICKER_PAGE_SIZE;
    popover.replaceChildren();
    search = element("input", "console-model-picker-search");
    search.type = "search";
    search.placeholder = t("搜索配置或模型");
    search.setAttribute("aria-label", t("搜索配置或模型"));
    search.setAttribute("aria-controls", `${id}-list`);
    search.autocomplete = "off";
    search.hidden = groups.reduce((count, group) => count + group.options.length, 0) < MODEL_PICKER_SEARCH_THRESHOLD;
    if (search.hidden) query = "";
    search.value = query;
    search.addEventListener("input", () => {
      query = search.value;
      limit = MODEL_PICKER_PAGE_SIZE;
      list.scrollTop = 0;
      renderResults();
    });
    list = element("div", "console-model-picker-list");
    list.id = `${id}-list`;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", t("模型"));
    more = element("button", "console-model-picker-more", t("加载更多"));
    more.type = "button";
    more.addEventListener("click", () => {
      const firstNewIndex = buttons.length;
      limit += MODEL_PICKER_PAGE_SIZE;
      renderResults();
      focusOption(firstNewIndex);
    });
    status = element("div", "console-model-picker-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    popover.append(search, list, more, status);
    if (typeof getReasoning === "function") {
      reasoningPanel = element("section", "console-model-picker-reasoning");
      reasoningPanel.setAttribute("aria-label", t("推理等级"));
      popover.append(reasoningPanel);
      renderReasoningPanel();
    } else {
      reasoningPanel = undefined;
    }
    renderResults();
    if (searchFocused && !search.hidden) search.focus({ preventScroll: true });
    else if (previousKey) focusOption(Math.max(0, buttons.findIndex((button) => button.dataset.valueKey === previousKey)));
  }

  function position() {
    // 只在打开时读锚点尺寸；外层滚动/视口变化直接收起，不注册轮询或持续测量。
    const rect = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft || 0;
    const y = viewport?.offsetTop || 0;
    const width = viewport?.width || window.innerWidth;
    const height = viewport?.height || window.innerHeight;
    const padding = 8;
    const gap = 6;
    const below = Math.max(0, y + height - rect.bottom - padding - gap);
    const above = Math.max(0, rect.top - y - padding - gap);
    const placement = unified
      ? (above >= Math.min(340, below) ? "top" : "bottom")
      : (below >= Math.min(320, above) ? "bottom" : "top");
    const minMenuWidth = unified ? 320 : 300;
    const menuWidth = Math.max(0, Math.min(Math.max(rect.width, minMenuWidth), 420, width - padding * 2));
    const maxHeight = Math.min(unified ? 520 : 480, placement === "bottom" ? below : above);
    popover.dataset.placement = placement;
    popover.style.width = `${menuWidth}px`;
    popover.style.maxHeight = `${maxHeight}px`;
    popover.style.left = `${Math.max(x + padding, Math.min(rect.left, x + width - menuWidth - padding))}px`;
    popover.style.top = placement === "bottom" ? `${rect.bottom + gap}px` : "auto";
    popover.style.bottom = placement === "top" ? `${window.innerHeight - rect.top + gap}px` : "auto";
  }

  function onOutside(event) {
    if (!anchor.contains(event.target) && !popover.contains(event.target)) close(false, "outside");
  }
  function onViewportChange(event) {
    if (event.type === "scroll" && event.target?.nodeType && popover.contains(event.target)) return;
    close(popover.contains(document.activeElement), "viewport");
  }
  function bindOpenEvents(bind) {
    const method = bind ? "addEventListener" : "removeEventListener";
    document[method]("pointerdown", onOutside, true);
    document[method]("scroll", onViewportChange, true);
    window[method]("resize", onViewportChange);
    window.visualViewport?.[method]("resize", onViewportChange);
    window.visualViewport?.[method]("scroll", onViewportChange);
  }
  function open() {
    if (destroyed || opened || anchor.disabled) return;
    opened = true;
    query = "";
    expanded.clear();
    if (expandSelectedGroup) {
      const currentConfigId = identity(getSelection()?.providerConfigId);
      if (currentConfigId) expanded.add(currentConfigId);
    }
    render();
    popover.hidden = false;
    anchor.setAttribute("aria-expanded", "true");
    position();
    bindOpenEvents(true);
    if (!search.hidden) search.focus({ preventScroll: true });
    else if (buttons.length) focusOption(Math.max(0, buttons.findIndex((button) => button.getAttribute("aria-selected") === "true")));
    else { popover.tabIndex = -1; popover.focus({ preventScroll: true }); }
  }
  function focusedGroupId(event) {
    const target = event.target;
    if (target?.dataset?.groupId) return target.dataset.groupId;
    // 在型号上按左方向键时收起所属分组并回到组标题。
    const key = target?.dataset?.valueKey;
    if (!key) return "";
    try { return identity(JSON.parse(key)[0]); } catch { return ""; }
  }
  function close(restoreFocus = true, reason = "programmatic") {
    if (!opened) return;
    opened = false;
    effortDrag = null;
    bindOpenEvents(false);
    popover.hidden = true;
    anchor.setAttribute("aria-expanded", "false");
    // 关闭即释放目录快照和选项监听器；再次打开从当前页面状态读取。
    popover.replaceChildren();
    groups = [];
    buttons = [];
    search = list = more = status = reasoningPanel = undefined;
    activeIndex = -1;
    if (restoreFocus) anchor.focus({ preventScroll: true });
    onClose?.({ reason, restoreFocus });
  }
  function onKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true, "escape");
      return;
    }
    if (event.key === "Tab") {
      // 先回到锚按钮再让浏览器执行正常 Tab，不把键盘焦点困在浮层。
      close(true, "tab");
      return;
    }
    if (reasoningPanel?.contains(event.target)) {
      return;
    }
    if (event.target === more) {
      if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        focusOption(["ArrowUp", "End"].includes(event.key) ? buttons.length - 1 : 0);
      }
      return;
    }
    const searching = event.target === search;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      if (searching && ["Home", "End"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Home") focusOption(0);
      else if (event.key === "End") focusOption(buttons.length - 1);
      else if (searching || activeIndex < 0) focusOption(event.key === "ArrowUp" ? buttons.length - 1 : 0);
      else if (event.key === "ArrowDown" && activeIndex === buttons.length - 1 && !more.hidden) more.focus({ preventScroll: true });
      else focusOption((activeIndex + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length);
    } else if (event.key === "Enter" && searching) {
      event.preventDefault();
      buttons[Math.max(0, activeIndex)]?.click();
    } else if (!single && !searching && ["ArrowRight", "ArrowLeft"].includes(event.key)) {
      // 右键展开、左键收起；已处于目标状态时只把焦点放回组标题。
      const groupId = focusedGroupId(event);
      if (!groupId) return;
      event.preventDefault();
      const wantOpen = event.key === "ArrowRight";
      if (expanded.has(groupId) !== wantOpen) toggleGroup(groupId);
      else focusOption(Math.max(0, buttons.findIndex((button) => button.dataset.groupId === groupId)));
    }
  }
  function onAnchorClick() { if (opened) close(true); else open(); }
  function onAnchorKeydown(event) {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      open();
      if (event.key === "ArrowDown") focusOption(0);
      if (event.key === "ArrowUp") focusOption(buttons.length - 1);
    } else if (opened && event.key === "Escape") onKeydown(event);
  }
  if (bindAnchor) {
    anchor.addEventListener("click", onAnchorClick);
    anchor.addEventListener("keydown", onAnchorKeydown);
  }
  popover.addEventListener("keydown", onKeydown);
  function destroy() {
    if (destroyed) return;
    close(popover.contains(document.activeElement));
    destroyed = true;
    anchor.removeEventListener("click", onAnchorClick);
    anchor.removeEventListener("keydown", onAnchorKeydown);
    popover.removeEventListener("keydown", onKeydown);
    for (const [name, value] of savedAnchor) {
      if (value === null) anchor.removeAttribute(name); else anchor.setAttribute(name, value);
    }
    for (const [name, value] of savedPopover) {
      if (value === null) popover.removeAttribute(name); else popover.setAttribute(name, value);
    }
    if (!hadClass) popover.classList.remove("console-model-picker");
    if (!hadUnifiedClass) popover.classList.remove("is-unified");
    delete popover.dataset.placement;
    popover.removeAttribute("tabindex");
    popover.replaceChildren();
  }
  return { open, close, render, destroy };
}
