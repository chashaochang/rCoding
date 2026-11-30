// 提示保持可复制：阅读、键盘聚焦或选中文字时暂停自动关闭；
// 错误提示也默认在短暂展示后自动消失（仅显式 persistent 时常驻），避免瞬态报错长期挂在右上角。
export function createConsoleNotice({
  document,
  notice,
  message,
  close,
  durationMs = 15_000,
  riskDurationMs = 8_000,
}) {
  const window = document.defaultView;
  let timer;
  let hovered = false;
  let persistent = false;
  let currentDurationMs = durationMs;
  let currentTag = "";

  function hasSelection() {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
    return selection.getRangeAt(0).intersectsNode(notice);
  }

  function schedule() {
    window.clearTimeout(timer);
    if (notice.classList.contains("hidden") || persistent || hovered
      || notice.contains(document.activeElement) || hasSelection()) return;
    timer = window.setTimeout(dismiss, currentDurationMs);
  }

  function dismiss() {
    window.clearTimeout(timer);
    currentTag = "";
    notice.classList.add("hidden");
  }

  function dismissByTag(tag) {
    if (!tag || currentTag !== tag) return;
    dismiss();
  }

  notice.addEventListener("pointerenter", () => { hovered = true; schedule(); });
  notice.addEventListener("pointerleave", () => { hovered = false; schedule(); });
  notice.addEventListener("focusin", schedule);
  notice.addEventListener("focusout", () => queueMicrotask(schedule));
  document.addEventListener("selectionchange", schedule);
  close.addEventListener("click", dismiss);

  return {
    show(text, tone = "attention", options = {}) {
      const safeOptions = options && typeof options === "object" ? options : {};
      const isRisk = tone === "risk";
      message.textContent = text;
      persistent = safeOptions.persistent === true;
      currentTag = typeof safeOptions.tag === "string" ? safeOptions.tag : "";
      currentDurationMs = Number.isFinite(safeOptions.durationMs)
        ? Math.max(1_000, safeOptions.durationMs)
        : (isRisk ? riskDurationMs : durationMs);
      notice.classList.toggle("risk", isRisk);
      notice.classList.remove("hidden");
      schedule();
    },
    dismiss,
    dismissByTag,
  };
}
