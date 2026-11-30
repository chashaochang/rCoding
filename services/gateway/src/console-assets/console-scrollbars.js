export const DEFAULT_SCROLLBAR_IDLE_MS = 800;

function scrollTarget(document, eventTarget) {
  if (eventTarget === document) {
    return document.scrollingElement || document.documentElement;
  }
  return eventTarget?.classList ? eventTarget : null;
}

export function installAutoHideScrollbars(
  document,
  { idleMs = DEFAULT_SCROLLBAR_IDLE_MS } = {},
) {
  const window = document?.defaultView;
  if (!document || !window) {
    return () => {};
  }
  const timers = new WeakMap();

  const handleScroll = (event) => {
    const target = scrollTarget(document, event.target);
    if (!target) {
      return;
    }
    target.classList.add("console-scrollbar-active");
    window.clearTimeout(timers.get(target));
    const timer = window.setTimeout(() => {
      timers.delete(target);
      target.classList.remove("console-scrollbar-active");
    }, idleMs);
    timers.set(target, timer);
  };

  document.addEventListener("scroll", handleScroll, true);
  return () => {
    document.removeEventListener("scroll", handleScroll, true);
  };
}
