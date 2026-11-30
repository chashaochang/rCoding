const MODEL_COLLATOR = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

const DEFAULT_REASONING_OPTION = Object.freeze({
  value: "",
  label: "默认 Default",
});

const REASONING_LABELS = Object.freeze([
  { value: "none", label: "无推理 None" },
  { value: "minimal", label: "极低 Minimal" },
  { value: "low", label: "低 Low" },
  { value: "medium", label: "中 Medium" },
  { value: "high", label: "高 High" },
  { value: "xhigh", label: "极高 XHigh" },
  { value: "max", label: "最高 Max" },
  { value: "ultra", label: "超高 Ultra" },
]);

const controllers = new WeakMap();
const boundDocuments = new WeakSet();
let openController = null;
let selectSequence = 0;

export function sortModelOptions(models = []) {
  return [...models].sort((left, right) => MODEL_COLLATOR.compare(
    left?.label || left?.id || "",
    right?.label || right?.id || "",
  ));
}

export function reasoningOptionsForModel(model) {
  const supportedReasoningEfforts = new Set(
    !["unsupported", "unknown"].includes(model?.reasoning?.status) && Array.isArray(model?.supportedReasoningEfforts)
      ? model.supportedReasoningEfforts.map((item) => String(item))
      : [],
  );
  return [
    { ...DEFAULT_REASONING_OPTION, label: t(DEFAULT_REASONING_OPTION.label) },
    ...[...supportedReasoningEfforts].slice(0, 32).map((value) => {
      const metadata = model?.reasoning?.efforts?.find((item) => item.id === value);
      const known = REASONING_LABELS.find((item) => item.value === value);
      return {
        value,
        label: metadata?.label && metadata.label !== value
          ? String(metadata.label)
          : known ? t(known.label) : value,
      };
    }),
  ];
}

export function supportsFastServiceTier(model) {
  return Array.isArray(model?.supportedServiceTiers)
    && model.supportedServiceTiers.some((item) => String(item) === "fast");
}

export function normalizeRuntimeConfigForModel(config = {}, model) {
  const allowedReasoningEfforts = new Set(
    !["unsupported", "unknown"].includes(model?.reasoning?.status) && Array.isArray(model?.supportedReasoningEfforts)
      ? model.supportedReasoningEfforts.map((item) => String(item))
      : [],
  );
  const reasoningEffort = String(config.reasoningEffort || "");
  return {
    model: String(config.model || ""),
    reasoningEffort: allowedReasoningEfforts.has(reasoningEffort)
      ? reasoningEffort
      : "",
    serviceTier: config.serviceTier === "fast" && supportsFastServiceTier(model)
      ? "fast"
      : "",
  };
}

function createIcon(document, paths, className) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add(className);
  for (const pathData of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    svg.append(path);
  }
  return svg;
}

function directLabelText(select) {
  const label = select.closest("label");
  if (!label) {
    return "";
  }
  for (const child of label.children) {
    if (child !== select && child.tagName === "SPAN") {
      return child.textContent?.trim() || "";
    }
  }
  return "";
}

function selectedOption(select) {
  return Array.from(select.options).find((option) => option.value === select.value)
    || select.options[select.selectedIndex]
    || select.options[0];
}

function enabledOptionIndexes(controller) {
  return controller.optionButtons
    .map((button, index) => (button.disabled ? -1 : index))
    .filter((index) => index >= 0);
}

function focusOption(controller, requestedIndex) {
  const enabledIndexes = enabledOptionIndexes(controller);
  if (enabledIndexes.length === 0) {
    return;
  }
  let nextIndex = requestedIndex;
  if (!enabledIndexes.includes(nextIndex)) {
    nextIndex = enabledIndexes[0];
  }
  controller.activeIndex = nextIndex;
  const button = controller.optionButtons[nextIndex];
  button?.focus({ preventScroll: true });
  // 只滚动选项列表，避免 scrollIntoView 连带滚动任务抽屉和页面。
  if (button) {
    const top = button.offsetTop;
    const bottom = top + button.offsetHeight;
    if (top < controller.menu.scrollTop) controller.menu.scrollTop = top;
    else if (bottom > controller.menu.scrollTop + controller.menu.clientHeight) {
      controller.menu.scrollTop = bottom - controller.menu.clientHeight;
    }
  }
}

function moveOptionFocus(controller, direction) {
  const enabledIndexes = enabledOptionIndexes(controller);
  if (enabledIndexes.length === 0) {
    return;
  }
  const currentPosition = enabledIndexes.indexOf(controller.activeIndex);
  const normalizedPosition = currentPosition >= 0 ? currentPosition : 0;
  const nextPosition = (
    normalizedPosition + direction + enabledIndexes.length
  ) % enabledIndexes.length;
  focusOption(controller, enabledIndexes[nextPosition]);
}

function positionMenu(controller) {
  const { trigger, menu, document } = controller;
  const window = document.defaultView;
  if (!window) {
    return;
  }
  const rect = trigger.getBoundingClientRect();
  controller.anchorPosition = { left: rect.left, top: rect.top };
  const viewportPadding = 8;
  const maxWidth = Math.max(
    rect.width,
    Math.min(360, window.innerWidth - viewportPadding * 2),
  );
  menu.style.minWidth = `${Math.round(rect.width)}px`;
  menu.style.maxWidth = `${Math.round(maxWidth)}px`;
  menu.style.width = "max-content";

  const measuredWidth = Math.min(
    Math.max(rect.width, menu.scrollWidth),
    maxWidth,
  );
  const measuredHeight = Math.min(menu.scrollHeight, 260);
  const spaceBelow = window.innerHeight - rect.bottom - viewportPadding;
  const spaceAbove = rect.top - viewportPadding;
  const placement = spaceBelow >= Math.min(measuredHeight, 180)
    || spaceBelow >= spaceAbove
    ? "bottom"
    : "top";
  const left = Math.min(
    Math.max(viewportPadding, rect.left),
    Math.max(viewportPadding, window.innerWidth - measuredWidth - viewportPadding),
  );
  const top = placement === "bottom"
    ? rect.bottom + 4
    : Math.max(viewportPadding, rect.top - measuredHeight - 4);

  menu.dataset.placement = placement;
  menu.style.width = `${Math.round(measuredWidth)}px`;
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function closeController(controller, restoreFocus = false) {
  if (!controller || controller.menu.hidden) {
    return;
  }
  controller.menu.hidden = true;
  controller.wrapper.classList.remove("open");
  controller.trigger.setAttribute("aria-expanded", "false");
  controller.optionButtons = [];
  controller.activeIndex = -1;
  if (openController === controller) {
    openController = null;
  }
  if (restoreFocus) {
    controller.trigger.focus({ preventScroll: true });
  }
}

export function closeOpenThemedSelect(restoreFocus = false) {
  closeController(openController, restoreFocus);
}

function chooseOption(controller, index) {
  const option = controller.select.options[index];
  if (!option || option.disabled) {
    return;
  }
  const changed = controller.select.value !== option.value;
  controller.select.value = option.value;
  refreshThemedSelect(controller.select);
  closeController(controller, true);
  if (changed) {
    controller.select.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

function handleOptionKeydown(controller, event) {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    moveOptionFocus(controller, 1);
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    moveOptionFocus(controller, -1);
    return;
  }
  if (event.key === "Home") {
    event.preventDefault();
    focusOption(controller, enabledOptionIndexes(controller)[0]);
    return;
  }
  if (event.key === "End") {
    event.preventDefault();
    const enabledIndexes = enabledOptionIndexes(controller);
    focusOption(controller, enabledIndexes[enabledIndexes.length - 1]);
    return;
  }
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    chooseOption(controller, controller.activeIndex);
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    // 先收起选项，避免同一次按键继续关闭承载它的任务或配置弹窗。
    event.stopPropagation();
    closeController(controller, true);
  }
}

function buildMenu(controller) {
  const { document, menu, select } = controller;
  menu.replaceChildren();
  controller.optionButtons = Array.from(select.options).map((option, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.id = `${controller.menuId}-option-${index}`;
    button.className = "themed-select-option";
    button.setAttribute("role", "option");
    button.setAttribute(
      "aria-selected",
      option.value === select.value ? "true" : "false",
    );
    button.disabled = option.disabled;
    button.tabIndex = -1;

    const label = document.createElement("span");
    label.className = "themed-select-option-label";
    label.textContent = option.textContent || option.value;
    button.append(label);
    if (option.value === select.value) {
      button.append(createIcon(
        document,
        ["m5 12 4 4L19 6"],
        "themed-select-check",
      ));
    }
    button.addEventListener("click", () => chooseOption(controller, index));
    button.addEventListener("keydown", (event) => {
      controller.activeIndex = index;
      handleOptionKeydown(controller, event);
    });
    return button;
  });
  menu.append(...controller.optionButtons);
}

function openSelect(controller, direction = 0) {
  if (controller.select.disabled) {
    return;
  }
  if (openController && openController !== controller) {
    closeController(openController);
  }
  // 跟随所属弹窗的层叠上下文，避免 body 下的菜单被弹窗遮罩挡住。
  const menuHost = controller.select.closest('[role="dialog"], dialog') || controller.document.body;
  if (controller.menu.parentNode !== menuHost) menuHost.append(controller.menu);
  buildMenu(controller);
  controller.menu.hidden = false;
  controller.wrapper.classList.add("open");
  controller.trigger.setAttribute("aria-expanded", "true");
  openController = controller;
  positionMenu(controller);

  const selectedIndex = Math.max(0, controller.select.selectedIndex);
  const enabledIndexes = enabledOptionIndexes(controller);
  let targetIndex = enabledIndexes.includes(selectedIndex)
    ? selectedIndex
    : enabledIndexes[0];
  if (direction !== 0 && enabledIndexes.length > 0) {
    const selectedPosition = enabledIndexes.indexOf(targetIndex);
    const nextPosition = Math.max(
      0,
      Math.min(enabledIndexes.length - 1, selectedPosition + direction),
    );
    targetIndex = enabledIndexes[nextPosition];
  }
  focusOption(controller, targetIndex);
}

function bindDocumentCloseEvents(document) {
  if (boundDocuments.has(document)) {
    return;
  }
  boundDocuments.add(document);
  document.addEventListener("pointerdown", (event) => {
    if (
      openController
      && !openController.wrapper.contains(event.target)
      && !openController.menu.contains(event.target)
    ) {
      closeOpenThemedSelect();
    }
  });
  document.addEventListener("scroll", (event) => {
    // 菜单自身需要保留滚动；只有外层页面或容器滚动时才关闭浮层。
    if (openController && event.target === openController.menu) {
      return;
    }
    if (openController?.anchorPosition) {
      const rect = openController.trigger.getBoundingClientRect();
      // 点击前的自动滚动事件可能晚于菜单展开到达；锚点未移动时保留菜单。
      if (Math.abs(rect.left - openController.anchorPosition.left) < 0.5
        && Math.abs(rect.top - openController.anchorPosition.top) < 0.5) return;
    }
    closeOpenThemedSelect();
  }, true);
  document.defaultView?.addEventListener(
    "resize",
    () => closeOpenThemedSelect(),
  );
}

function enhanceSelect(select, { menuClassName = "" } = {}) {
  if (!select || controllers.has(select)) {
    return controllers.get(select);
  }
  const document = select.ownerDocument;
  const wrapper = document.createElement("span");
  wrapper.className = "themed-select";
  select.parentNode?.insertBefore(wrapper, select);
  wrapper.append(select);

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "themed-select-trigger";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  const accessibleLabel = select.getAttribute("aria-label")
    || directLabelText(select)
    || "选择选项";
  trigger.setAttribute("aria-label", accessibleLabel);

  const triggerLabel = document.createElement("span");
  triggerLabel.className = "themed-select-trigger-label";
  trigger.append(
    triggerLabel,
    createIcon(document, ["m6 9 6 6 6-6"], "themed-select-chevron"),
  );
  wrapper.append(trigger);

  const menuId = `themed-select-menu-${selectSequence += 1}`;
  const menu = document.createElement("div");
  menu.id = menuId;
  menu.className = `themed-select-menu${menuClassName ? ` ${menuClassName}` : ""}`;
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", accessibleLabel);
  menu.hidden = true;
  document.body.append(menu);
  trigger.setAttribute("aria-controls", menuId);

  const originalTabIndex = select.getAttribute("tabindex");
  const originalAriaHidden = select.getAttribute("aria-hidden");
  select.classList.add("native-select-enhanced");
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");

  const controller = {
    document,
    select,
    wrapper,
    trigger,
    triggerLabel,
    menu,
    menuId,
    optionButtons: [],
    activeIndex: -1,
    originalTabIndex,
    originalAriaHidden,
  };
  controllers.set(select, controller);
  bindDocumentCloseEvents(document);

  trigger.addEventListener("click", () => {
    if (openController === controller) {
      closeController(controller);
    } else {
      openSelect(controller);
    }
  });
  trigger.addEventListener("keydown", (event) => {
    if (
      event.key === "Enter"
      || event.key === " "
      || event.key === "ArrowDown"
      || event.key === "ArrowUp"
    ) {
      event.preventDefault();
      openSelect(
        controller,
        event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0,
      );
    }
  });
  controller.onChange = () => refreshThemedSelect(select);
  controller.onReset = () => {
    queueMicrotask(() => refreshThemedSelect(select));
  };
  controller.form = select.form;
  select.addEventListener("change", controller.onChange);
  controller.form?.addEventListener("reset", controller.onReset);
  refreshThemedSelect(select);
  return controller;
}

export function enhanceSelects(selects, options) {
  for (const select of selects || []) {
    enhanceSelect(select, options);
  }
}

// 动态表单重绘前显式释放浮层与表单监听，避免 body 累积已离开页面的菜单。
export function disposeThemedSelects(selects) {
  for (const select of selects || []) {
    const controller = controllers.get(select);
    if (!controller) continue;
    closeController(controller);
    controller.menu.remove();
    select.removeEventListener("change", controller.onChange);
    controller.form?.removeEventListener("reset", controller.onReset);
    select.classList.remove("native-select-enhanced");
    for (const [name, value] of [["tabindex", controller.originalTabIndex], ["aria-hidden", controller.originalAriaHidden]]) {
      if (value === null) select.removeAttribute(name);
      else select.setAttribute(name, value);
    }
    controller.wrapper.replaceWith(select);
    controllers.delete(select);
  }
}

export function refreshThemedSelect(select) {
  const controller = controllers.get(select);
  if (!controller) {
    return;
  }
  const option = selectedOption(select);
  const label = option?.textContent?.trim() || option?.value || "请选择";
  controller.triggerLabel.textContent = label;
  controller.trigger.title = label;
  controller.trigger.disabled = select.disabled;
  controller.trigger.setAttribute(
    "aria-disabled",
    select.disabled ? "true" : "false",
  );
  controller.wrapper.classList.toggle("disabled", select.disabled);
  if (select.disabled && openController === controller) {
    closeController(controller);
  } else if (openController === controller) {
    buildMenu(controller);
    positionMenu(controller);
  }
}
import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
