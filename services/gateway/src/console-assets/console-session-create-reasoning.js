// 新建草稿页的推理强度滑轨。它只负责视觉状态和选择事件，实际值仍保存在隐藏 select 中，
// 这样既能复用现有草稿快照/提交链路，也不会让拖动预览绕过模型能力校验。
export function createSessionCreateReasoningSlider({
  track,
  valueLabel,
  select,
  t = (value) => value,
  onChange = () => {},
  documentRef = globalThis.document,
}) {
  let options = [];
  let selectedValue = "";
  let disabled = true;
  let dragging = false;
  let previewIndex = null;

  function selectedIndex() {
    return options.findIndex((option) => option.value === selectedValue);
  }

  function progressForIndex(index) {
    return options.length <= 1 ? 0.5 : index / (options.length - 1);
  }

  function updateVisual(index = selectedIndex()) {
    const visibleIndex = Number.isInteger(index) ? index : -1;
    const progress = visibleIndex >= 0 ? progressForIndex(visibleIndex) : 0;
    track.style.setProperty("--effort-progress", String(progress));
    track.classList.toggle("is-unset", visibleIndex < 0);
    track.classList.toggle("is-ultra", options[visibleIndex]?.value === "ultra");
    track.classList.toggle("is-dragging", dragging);
    for (const stop of track.querySelectorAll(".session-runtime-effort-stop")) {
      const indexValue = Number(stop.dataset.effortIndex);
      stop.classList.toggle("is-filled", visibleIndex >= 0 && indexValue <= visibleIndex);
      stop.setAttribute("aria-checked", indexValue === visibleIndex ? "true" : "false");
      // 未选择时仍保留一个键盘入口，和会话运行面板的 roving tabindex 一致。
      stop.tabIndex = indexValue === visibleIndex
        || (visibleIndex < 0 && indexValue === 0) ? 0 : -1;
    }
    if (valueLabel) {
      valueLabel.textContent = options[visibleIndex]?.label || t("选择推理强度");
    }
  }

  function commitIndex(index) {
    const option = options[index];
    if (disabled || !option) return;
    selectedValue = option.value;
    select.value = selectedValue;
    previewIndex = null;
    updateVisual(index);
    onChange(selectedValue);
  }

  function indexForPointer(event) {
    const rect = track.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const progress = Math.max(0, Math.min(1, (event.clientX - rect.left) / width));
    return options.length <= 1 ? 0 : Math.round(progress * (options.length - 1));
  }

  function previewFromPointer(event) {
    if (disabled || options.length === 0) return;
    previewIndex = indexForPointer(event);
    updateVisual(previewIndex);
  }

  function handlePointerDown(event) {
    if (disabled || options.length === 0) return;
    // 档位按钮自己处理点击和键盘；空白轨道区域才进入拖动模式。
    if (event.target?.closest?.(".session-runtime-effort-stop")) return;
    event.preventDefault();
    dragging = true;
    track.setPointerCapture?.(event.pointerId);
    previewFromPointer(event);
  }

  function handlePointerMove(event) {
    if (dragging) previewFromPointer(event);
  }

  function handlePointerUp(event) {
    if (!dragging) return;
    previewFromPointer(event);
    const nextIndex = previewIndex;
    dragging = false;
    track.releasePointerCapture?.(event.pointerId);
    track.classList.remove("is-dragging");
    if (nextIndex !== null) commitIndex(nextIndex);
    else updateVisual();
  }

  function handlePointerCancel(event) {
    if (!dragging) return;
    dragging = false;
    previewIndex = null;
    track.releasePointerCapture?.(event.pointerId);
    track.classList.remove("is-dragging");
    updateVisual();
  }

  function handleStopKeydown(event) {
    const current = Number(event.currentTarget?.dataset?.effortIndex);
    if (!Number.isInteger(current)) return;
    const offset = {
      ArrowLeft: -1,
      ArrowUp: -1,
      ArrowRight: 1,
      ArrowDown: 1,
    }[event.key];
    if (event.key === "Home" || event.key === "End" || typeof offset === "number") {
      event.preventDefault();
      const next = event.key === "Home"
        ? 0
        : event.key === "End"
          ? options.length - 1
          : (current + offset + options.length) % options.length;
      commitIndex(next);
      track.querySelector(`[data-effort-index="${next}"]`)?.focus();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      commitIndex(current);
    }
  }

  function render(nextOptions = [], nextSelected = "", nextDisabled = false) {
    options = nextOptions.filter((option) => option?.value);
    selectedValue = options.some((option) => option.value === nextSelected)
      ? nextSelected
      : "";
    disabled = Boolean(nextDisabled || options.length === 0);
    dragging = false;
    previewIndex = null;
    track.replaceChildren();
    track.classList.toggle("is-disabled", disabled);
    track.setAttribute("aria-disabled", disabled ? "true" : "false");
    track.style.setProperty(
      "--effort-height",
      `${options.length >= 7 ? 36 : options.length >= 5 ? 40 : 44}px`,
    );

    const fill = documentRef.createElement("span");
    fill.className = "session-runtime-effort-fill";
    fill.setAttribute("aria-hidden", "true");
    const stops = documentRef.createElement("span");
    stops.className = "session-runtime-effort-stops";
    const thumb = documentRef.createElement("span");
    thumb.className = "session-runtime-effort-thumb";
    thumb.setAttribute("aria-hidden", "true");
    track.append(fill, stops, thumb);

    options.forEach((option, index) => {
      const button = documentRef.createElement("button");
      button.type = "button";
      button.className = "session-runtime-effort-stop";
      button.dataset.effortIndex = String(index);
      button.style.setProperty("--stop-progress", String(progressForIndex(index)));
      button.setAttribute("role", "radio");
      button.setAttribute("aria-label", option.label);
      button.title = option.label;
      button.disabled = disabled;
      const dot = documentRef.createElement("span");
      dot.className = "session-runtime-effort-dot";
      button.append(dot);
      button.addEventListener("click", () => commitIndex(index));
      button.addEventListener("keydown", handleStopKeydown);
      stops.append(button);
    });
    updateVisual();
  }

  track.addEventListener("pointerdown", handlePointerDown);
  track.addEventListener("pointermove", handlePointerMove);
  track.addEventListener("pointerup", handlePointerUp);
  track.addEventListener("pointercancel", handlePointerCancel);

  return {
    render,
    destroy() {
      track.removeEventListener("pointerdown", handlePointerDown);
      track.removeEventListener("pointermove", handlePointerMove);
      track.removeEventListener("pointerup", handlePointerUp);
      track.removeEventListener("pointercancel", handlePointerCancel);
      track.replaceChildren();
    },
  };
}
