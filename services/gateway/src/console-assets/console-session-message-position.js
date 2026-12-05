import {
  captureVisibleMessageAnchor,
  restoreVisibleMessageAnchor,
} from "./console-session-scroll-anchor.js?v=console-turn-files-scroll-anchor-20260929-schedule-recovery-20261020";
import { compensatedHistoryScrollTop } from "./console-session-history.js?v=console-history-reset-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-history-retain-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126";


export function createSessionMessagePositionController(options) {
  // 按 Tab 弱引用保存阅读意图；关闭或淘汰标签后不再保留它的状态。
  const positions = new WeakMap();
  const getStream = options.getStream;
  const getTab = options.getTab;
  const requestFrame = options.requestAnimationFrame || ((callback) => window.requestAnimationFrame(callback));
  const ResizeObserverApi = "ResizeObserver" in options ? options.ResizeObserver : globalThis.ResizeObserver;
  const cleanups = [];

  function position() {
    const tab = getTab();
    if (!tab) return null;
    let value = positions.get(tab);
    if (!value) {
      value = { following: true, revision: 0, scrollTop: getStream()?.scrollTop || 0, programmaticTop: null, userScrolling: false };
      positions.set(tab, value);
    }
    return value;
  }

  function current(snapshot) {
    return snapshot?.tab === getTab() && snapshot?.revision === (position()?.revision || 0);
  }

  function rememberProgrammaticScroll() {
    const value = position();
    if (value) {
      value.scrollTop = getStream()?.scrollTop || 0;
      value.programmaticTop = value.scrollTop;
      value.scrollHeight = getStream()?.scrollHeight || 0;
    }
  }

  function writeScrollTop(top) {
    const stream = getStream();
    if (stream) stream.scrollTop = top;
    rememberProgrammaticScroll();
  }

  function beginUserScroll(direction) {
    const value = position();
    if (!value) return;
    value.revision += 1;
    value.userScrolling = true;
    value.programmaticTop = null;
    // 先暂停，再等待浏览器提交滚动，避免近底部上滑的第一帧被流式消息抢走。
    if (direction <= 0) {
      value.following = false;
      options.onReadHistory?.(getTab());
    }
  }

  function observeScroll() {
    const stream = getStream();
    const value = position();
    if (!stream || !value) return;
    const top = stream.scrollTop;
    const delta = top - value.scrollTop;
    const programmatic = value.programmaticTop !== null && Math.abs(top - value.programmaticTop) <= 1;
    value.scrollTop = top;
    value.scrollHeight = stream.scrollHeight;
    value.programmaticTop = null;
    if (!programmatic && value.userScrolling && Math.abs(delta) > 1) {
      value.revision += 1;
      if (delta < 0) {
        value.following = false;
        options.onReadHistory?.(getTab());
      } else if (stream.scrollHeight - top - stream.clientHeight <= 2) {
        // 只有主动滚动真正到达底部才恢复跟随，定位补偿不改变阅读意图。
        value.following = true;
      }
    }
  }

  function capture(captureOptions = {}) {
    const stream = getStream();
    const value = position();
    const context = { tab: getTab(), revision: value?.revision || 0 };
    if (captureOptions.preservePrependAnchor) {
      return { ...context, preservePrependAnchor: true, scrollTop: stream?.scrollTop || 0, scrollHeight: stream?.scrollHeight || 0 };
    }
    const nearBottom = options.isNearBottom?.()
      ?? (!stream || stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 96);
    if (!captureOptions.preserveVisibleMessageAnchor && nearBottom && value?.following !== false) {
      return { ...context, nearBottom: true, scrollTop: stream?.scrollTop || 0 };
    }
    return { ...captureVisibleMessageAnchor(stream, options.getList()), ...context };
  }

  function scrollToLatest(snapshot = capture()) {
    if (!current(snapshot) || !getStream()) return false;
    const value = position();
    if (value) value.following = true;
    writeScrollTop(getStream().scrollHeight);
    settleAtLatest(snapshot, 2);
    return true;
  }

  // 视口外消息使用 content-visibility 估算高度，进入视口后才得到真实高度；
  // 跟随状态下再补两帧贴底，抵消首帧估算误差。用户在这期间滚动会让快照失效。
  function settleAtLatest(snapshot, remainingFrames) {
    if (remainingFrames <= 0) return;
    requestFrame(() => {
      const stream = getStream();
      if (!stream || !current(snapshot) || position()?.following === false) return;
      if (stream.scrollHeight - stream.scrollTop - stream.clientHeight > 1) writeScrollTop(stream.scrollHeight);
      settleAtLatest(snapshot, remainingFrames - 1);
    });
  }

  // 图片加载、代码高亮、流式输出都会让列表变高；仅当变高前已贴底且仍在跟随时继续贴底，
  // 搜索定位、阅读历史等不在底部的位置不受影响。
  function followLatestAfterResize() {
    const stream = getStream();
    const value = position();
    if (!stream || !value) return;
    const previousHeight = value.scrollHeight || stream.scrollHeight;
    const wasAtBottom = previousHeight - stream.scrollTop - stream.clientHeight <= 96;
    value.scrollHeight = stream.scrollHeight;
    if (value.following === false || !wasAtBottom) return;
    if (stream.scrollHeight - stream.scrollTop - stream.clientHeight > 1) writeScrollTop(stream.scrollHeight);
  }

  // 切走标签前记下阅读意图：贴底跟随，或可视消息锚点。content-visibility 下滚动高度含估算值，
  // 列表重建后同一个 scrollTop 会落到别的消息上，所以不能只存 scrollTop。
  function rememberTab() {
    const stream = getStream();
    const value = position();
    if (!stream || !value) return;
    const nearBottom = options.isNearBottom?.()
      ?? stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 96;
    value.leave = value.following !== false && nearBottom
      ? { nearBottom: true }
      : captureVisibleMessageAnchor(stream, options.getList());
  }

  // 进入标签时的目标视口，供首次渲染直接定位，避免先滚到别处再跳回。
  function entryViewport() {
    const value = position();
    const context = { tab: getTab(), revision: value?.revision || 0 };
    const leave = value?.leave;
    if (!leave || leave.nearBottom) return { ...context, nearBottom: true, scrollTop: getStream()?.scrollTop || 0 };
    return { ...leave, ...context };
  }

  function restore(snapshot) {
    const stream = getStream();
    if (!stream || !current(snapshot)) return;
    if (snapshot.preservePrependAnchor) {
      writeScrollTop(compensatedHistoryScrollTop(snapshot, stream.scrollHeight));
      const restoredTop = stream.scrollTop;
      requestFrame(() => {
        // 第一帧之后用户继续滚动或切换标签时，旧补偿必须失效。
        if (getStream() === stream && current(snapshot) && Math.abs(stream.scrollTop - restoredTop) <= 1) {
          writeScrollTop(compensatedHistoryScrollTop(snapshot, stream.scrollHeight));
        }
      });
    } else if (snapshot.preserveVisibleMessageAnchor) {
      restoreVisibleMessageAnchor(stream, options.getList(), snapshot);
      rememberProgrammaticScroll();
    } else if (snapshot.nearBottom) {
      scrollToLatest(snapshot);
    } else {
      writeScrollTop(snapshot.scrollTop);
    }
  }

  function attach() {
    const stream = getStream();
    if (!stream?.addEventListener || cleanups.length) return;
    const listen = (type, callback) => {
      stream.addEventListener(type, callback, { passive: true });
      cleanups.push(() => stream.removeEventListener(type, callback));
    };
    let touchY = null;
    listen("wheel", (event) => { if (event.deltaY) beginUserScroll(Math.sign(event.deltaY)); });
    listen("touchstart", (event) => { touchY = event.touches?.[0]?.clientY ?? null; });
    listen("touchmove", (event) => {
      const nextY = event.touches?.[0]?.clientY ?? null;
      if (touchY !== null && nextY !== null && nextY !== touchY) beginUserScroll(Math.sign(touchY - nextY));
      touchY = nextY;
    });
    listen("touchend", () => { touchY = null; });
    const list = options.getList?.();
    if (typeof ResizeObserverApi === "function" && list) {
      const observer = new ResizeObserverApi(() => followLatestAfterResize());
      observer.observe(list);
      cleanups.push(() => observer.disconnect());
    }
    listen("touchcancel", () => { touchY = null; });
    listen("pointerdown", (event) => {
      if (event.pointerType !== "touch" && event.target === stream) beginUserScroll(0);
    });
    listen("keydown", (event) => {
      if (event.target?.closest?.("input,textarea,select,[contenteditable='true']")) return;
      const direction = { ArrowUp: -1, PageUp: -1, Home: -1, ArrowDown: 1, PageDown: 1, End: 1 }[event.key];
      if (direction) beginUserScroll(direction);
      else if (event.key === " " && event.target === stream) beginUserScroll(event.shiftKey ? -1 : 1);
    });
  }

  function activateTab() {
    const value = position();
    if (value) {
      value.revision += 1;
      value.programmaticTop = null;
      value.userScrolling = false;
    }
  }

  return {
    capture, restore, scrollToLatest, beginUserScroll, observeScroll, activateTab, attach,
    rememberTab, entryViewport, followLatestAfterResize,
    destroy: () => { for (const cleanup of cleanups.splice(0)) cleanup(); },
  };
}
