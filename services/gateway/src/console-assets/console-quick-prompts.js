import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const DEFAULT_SESSION_QUICK_PROMPTS = ["继续", "开干", "给我整理思路", "给我设计一下"];
const CUSTOM_SESSION_QUICK_PROMPT_LIMIT = 12;
const CUSTOM_SESSION_QUICK_PROMPT_LENGTH = 120;

export function localizeDefaultSessionQuickPrompt(prompt, translate = t) {
  const normalized = String(prompt || "");
  return {
    prompt: normalized,
    label: DEFAULT_SESSION_QUICK_PROMPTS.includes(normalized)
      ? translate(normalized)
      : normalized,
  };
}

export function createQuickPromptsController({
  state, elements, setStorageValue, SESSION_QUICK_PROMPTS_KEY,
  SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY, el, clearNode,
}) {
  const items = elements.sessionQuickPrompts.querySelector(".session-quick-items");
  const addButton = elements.sessionQuickPrompts.querySelector("[data-action='add-quick-prompt']");
  function applySessionQuickPrompt(prompt) {
    if (!prompt || elements.sessionPromptInput.disabled) return;
    elements.sessionPromptInput.value = prompt;
    elements.sessionPromptInput.dispatchEvent(new Event("input", { bubbles: true }));
    elements.sessionPromptInput.focus();
  }

  function normalizeSessionQuickPrompt(value) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, CUSTOM_SESSION_QUICK_PROMPT_LENGTH);
  }

  function saveCustomQuickPrompts() {
    setStorageValue(globalThis.localStorage, SESSION_QUICK_PROMPTS_KEY, JSON.stringify(state.customQuickPrompts));
  }

  function saveHiddenDefaultQuickPrompts() {
    setStorageValue(globalThis.localStorage, SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY, JSON.stringify(state.hiddenDefaultQuickPrompts));
  }

  function visibleDefaultQuickPrompts() {
    return DEFAULT_SESSION_QUICK_PROMPTS.filter((prompt) => !state.hiddenDefaultQuickPrompts.includes(prompt));
  }

  function setQuickPromptError(message = "") {
    elements.sessionQuickPromptError.textContent = message;
    elements.sessionQuickPromptInput.setAttribute("aria-invalid", String(Boolean(message)));
  }

  function closeQuickPromptForm() {
    elements.sessionQuickPromptForm.classList.add("hidden");
    addButton.classList.remove("hidden");
    addButton.setAttribute("aria-expanded", "false");
    setQuickPromptError("");
    addButton.focus({ preventScroll: true });
  }

  function openQuickPromptForm() {
    addButton.classList.add("hidden");
    addButton.setAttribute("aria-expanded", "true");
    elements.sessionQuickPromptForm.classList.remove("hidden");
    elements.sessionQuickPromptInput.value = "";
    setQuickPromptError("");
    elements.sessionQuickPromptInput.focus();
  }

  function customQuickPromptExists(prompt) {
    return visibleDefaultQuickPrompts().includes(prompt) || state.customQuickPrompts.includes(prompt);
  }

  function renderQuickPromptChip(prompt, customIndex = -1, defaultPrompt = "", displayPrompt = prompt) {
    const removable = customIndex >= 0 || defaultPrompt;
    const chip = el("span", `session-quick-chip${customIndex >= 0 ? " custom" : ""}`);
    const button = el("button", "session-quick-prompt-button");
    button.type = "button";
    button.dataset.prompt = prompt;
    button.textContent = displayPrompt;
    button.title = displayPrompt;
    chip.append(button);
    if (removable) {
      const removeButton = el("button", "session-quick-remove-button", "×");
      removeButton.type = "button";
      if (customIndex >= 0) {
        removeButton.dataset.action = "remove-quick-prompt";
        removeButton.dataset.index = String(customIndex);
      } else {
        removeButton.dataset.action = "hide-default-quick-prompt";
        removeButton.dataset.prompt = defaultPrompt;
      }
      removeButton.setAttribute("aria-label", tf("删除 {name}", { name: displayPrompt }));
      chip.append(removeButton);
    }
    return chip;
  }

  function renderSessionQuickPrompts() {
    // 只更新指令列表，保留同行编辑器的焦点、输入法组合和未确认内容。
    clearNode(items);
    const defaultPrompts = visibleDefaultQuickPrompts();
    defaultPrompts.forEach((prompt) => {
      const presentation = localizeDefaultSessionQuickPrompt(prompt);
      items.append(
        renderQuickPromptChip(presentation.prompt, -1, prompt, presentation.label),
      );
    });
    const customPromptItems = state.customQuickPrompts
      .map((prompt, index) => ({ prompt, index }))
      .filter((item) => !defaultPrompts.includes(item.prompt));
    customPromptItems.forEach((item) => {
      items.append(renderQuickPromptChip(item.prompt, item.index));
    });
    updateSessionQuickPromptAvailability();
  }

  function updateSessionQuickPromptAvailability() {
    const disabled = elements.sessionPromptInput.disabled;
    elements.sessionQuickPrompts.querySelectorAll(".session-quick-prompt-button").forEach((button) => { button.disabled = disabled; });
  }

  function addCustomQuickPrompt(event) {
    event?.preventDefault();
    const prompt = normalizeSessionQuickPrompt(elements.sessionQuickPromptInput.value);
    if (!prompt) { setQuickPromptError(t("请输入常用指令")); return; }
    if (customQuickPromptExists(prompt)) { setQuickPromptError(t("这个指令已存在")); return; }
    if (state.customQuickPrompts.length >= CUSTOM_SESSION_QUICK_PROMPT_LIMIT) {
      setQuickPromptError(tf("最多保存 {count} 条", { count: CUSTOM_SESSION_QUICK_PROMPT_LIMIT }));
      return;
    }
    state.customQuickPrompts.push(prompt);
    saveCustomQuickPrompts();
    renderSessionQuickPrompts();
    closeQuickPromptForm();
    items.scrollLeft = items.scrollWidth;
  }

  function handleQuickPromptInputKeydown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeQuickPromptForm();
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    addCustomQuickPrompt(event);
  }

  function removeCustomQuickPrompt(index) {
    if (index < 0 || index >= state.customQuickPrompts.length) return;
    state.customQuickPrompts.splice(index, 1);
    saveCustomQuickPrompts();
    renderSessionQuickPrompts();
  }

  function hideDefaultQuickPrompt(prompt) {
    const normalized = normalizeSessionQuickPrompt(prompt);
    if (!DEFAULT_SESSION_QUICK_PROMPTS.includes(normalized) || state.hiddenDefaultQuickPrompts.includes(normalized)) return;
    state.hiddenDefaultQuickPrompts.push(normalized);
    saveHiddenDefaultQuickPrompts();
    renderSessionQuickPrompts();
  }

  function handleSessionQuickPromptsClick(event) {
    const target = event.target instanceof Element ? event.target.closest("button") : null;
    if (!target || !elements.sessionQuickPrompts.contains(target)) return;
    if (target.dataset.action === "add-quick-prompt") { openQuickPromptForm(); return; }
    if (target.dataset.action === "remove-quick-prompt") { removeCustomQuickPrompt(Number(target.dataset.index)); return; }
    if (target.dataset.action === "hide-default-quick-prompt") { hideDefaultQuickPrompt(target.dataset.prompt || ""); return; }
    if (target.hasAttribute("data-prompt")) applySessionQuickPrompt(target.dataset.prompt);
  }

  return {
    renderSessionQuickPrompts, updateSessionQuickPromptAvailability,
    addCustomQuickPrompt, closeQuickPromptForm,
    handleQuickPromptInputKeydown, handleSessionQuickPromptsClick,
  };
}
