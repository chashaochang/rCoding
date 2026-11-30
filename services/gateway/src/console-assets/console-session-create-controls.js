// 新建页复用会话页的弹层结构与控制器；独立状态和草稿回调确保不会修改已有会话。
export function createSessionCreateControls({
  documentRef = document, getContext, saveDraft, createRuntimeController,
  createPermissionController, t,
}) {
  const host = documentRef.getElementById("sessionCreateRuntimeControls");
  const localState = {};
  let contextKey = "";

  function copyControl(buttonId, prefix) {
    const original = documentRef.getElementById(buttonId).parentElement;
    const copy = original.cloneNode(true);
    const ids = new Map();
    for (const node of copy.querySelectorAll("[id]")) {
      const oldId = node.id;
      node.id = `${prefix}${oldId.slice("session".length)}`;
      ids.set(oldId, node.id);
      // 草稿没有会话上下文用量，不能克隆出第二份用量指示器。
      if (oldId === "sessionContextUsage") node.remove();
    }
    for (const node of copy.querySelectorAll("[aria-controls]")) {
      node.setAttribute("aria-controls", ids.get(node.getAttribute("aria-controls")));
    }
    host.append(copy);
    return (id) => documentRef.getElementById(ids.get(id));
  }

  const runtimeNode = copyControl("sessionRuntimeConfigButton", "sessionCreate");
  const permissionNode = copyControl("sessionPermissionButton", "sessionCreate");
  permissionNode("sessionPermissionLabel").classList.add("sr-only");
  const runtimePopover = runtimeNode("sessionRuntimeConfigPopover");
  const permissionPopover = permissionNode("sessionPermissionPopover");
  const runtimeButton = runtimeNode("sessionRuntimeConfigButton");
  const permissionButton = permissionNode("sessionPermissionButton");
  // 新建页的模型与推理等级/速度已合并至左侧一体化选择器，此处仅保留权限控制入口。
  if (runtimeButton?.parentElement) {
    runtimeButton.parentElement.hidden = true;
  }
  const runtime = createRuntimeController({
    state: localState,
    elements: {
      button: runtimeButton,
      summary: runtimeNode("sessionRuntimeConfigSummary"),
      popover: runtimePopover,
      rootPanel: runtimeNode("sessionRuntimeRootPanel"),
      modelButton: runtimeNode("sessionRuntimeModelButton"),
      modelValue: runtimeNode("sessionRuntimeModelValue"),
      fastToggle: runtimeNode("sessionRuntimeFastToggle"),
      reasoningSection: runtimeNode("sessionRuntimeReasoningSection"),
      reasoningValue: runtimeNode("sessionRuntimeReasoningValue"),
      reasoningGroup: runtimeNode("sessionRuntimeReasoningGroup"),
    },
    getSelectedSession: () => getContext().session,
    getSessionModels: () => getContext().catalog?.models || [],
    getProviderCatalog: () => getContext().catalog || {},
    // 模型仍由左侧分组菜单选择，此弹层只处理推理强度和速度。
    getProviderCapabilities: () => {
      const capabilities = getContext().capabilities;
      return { ...capabilities, runtimeConfig: { ...capabilities.runtimeConfig, model: false } };
    },
    saveDraft: (draft) => { saveDraft(draft); render(); },
    documentRef,
  });
  const permission = createPermissionController({
    state: localState,
    elements: {
      button: permissionButton,
      label: permissionNode("sessionPermissionLabel"),
      popover: permissionPopover,
      options: permissionNode("sessionPermissionOptions"),
    },
    getSelectedSession: () => getContext().session,
    getProviderCapabilities: () => getContext().capabilities,
    saveDraft: (draft) => { saveDraft(draft); render(); },
    documentRef,
  });

  // 草稿位于可滚动工作台中；弹层固定在视口内，避免窄屏或软键盘下被裁掉。
  function position(popover, button) {
    if (popover.classList.contains("hidden")) return;
    const viewport = documentRef.documentElement;
    const anchor = button.getBoundingClientRect();
    const box = popover.getBoundingClientRect();
    popover.style.left = `${Math.max(12, Math.min(anchor.right - box.width, viewport.clientWidth - box.width - 12))}px`;
    const above = anchor.top - box.height - 8;
    popover.style.top = `${Math.max(12, Math.min(above >= 12 ? above : anchor.bottom + 8, viewport.clientHeight - box.height - 12))}px`;
  }

  function render() {
    const context = getContext();
    const nextKey = `${context.session?.providerConfigId}:${context.session?.modelOverride}:${context.session?.sessionType}`;
    if (contextKey !== nextKey) close();
    contextKey = nextKey;
    // 弹层打开期间也以表单草稿为准；能力刷新不能继续提交旧型号的参数。
    if (localState.sessionRuntimeConfigOpen && localState.sessionRuntimeConfigDraft) {
      Object.assign(localState.sessionRuntimeConfigDraft, {
        reasoningEffort: context.session?.reasoningEffort || "",
        serviceTier: context.session?.serviceTier || "",
      });
    }
    localState.sessionRuntimeConfigSaving = context.loading;
    localState.sessionPermissionSaving = context.loading;
    if (!context.visible || context.loading) close();
    runtime.render();
    permission.render();
    runtimeButton.title = `${t("运行配置")} · ${runtimeNode("sessionRuntimeConfigSummary").textContent}`;
    runtimeButton.setAttribute("aria-label", runtimeButton.title);
    position(runtimePopover, runtimeButton);
    position(permissionPopover, permissionButton);
  }

  function close() {
    runtime.close({ render: false });
    runtimePopover.classList.add("hidden");
    runtimePopover.setAttribute("aria-hidden", "true");
    permission.close();
  }
  runtimeButton.addEventListener("click", () => {
    permission.close();
    position(runtimePopover, runtimeButton);
    runtimeNode("sessionRuntimeReasoningGroup").querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
  });
  permissionButton.addEventListener("click", () => {
    runtime.close();
    position(permissionPopover, permissionButton);
  });
  return {
    render, close,
    handlePointerDown(event) { runtime.handlePointerDown(event); permission.handlePointerDown(event); },
    handleEscape(event) { return runtime.handleEscape(event) || permission.handleEscape(event); },
    handleScroll(event) { runtime.handleScroll(event); permission.handleScroll(event); },
  };
}
