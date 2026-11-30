import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

import { createPreviewZoom } from "./console-image-preview-zoom.js?v=preview-20261120";

const iconSheet = new URL("./console-preview-icons.svg", import.meta.url);
function iconAction(document, control, icon, label) {
  control.setAttribute("aria-label", label);
  control.title = label;
  let svg = control.firstElementChild;
  if (!svg) {
    const ns = "http://www.w3.org/2000/svg";
    svg = document.createElementNS(ns, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.append(document.createElementNS(ns, "use"));
    control.append(svg);
  }
  svg.firstElementChild.setAttribute("href", `${iconSheet}#${icon}`);
}

// 会话流水里的通用图片大图预览：Markdown 图片、用户附件图片都走这里。
// 消息里的 blob URL 在缩略图加载完就会释放，预览时必须通过 load() 重新取一次图片数据。
export function createConsoleImagePreview({
  document,
  urlApi = document?.defaultView?.URL || globalThis.URL,
  onFeedback = null,
}) {
  let overlay = null;
  let body = null;
  let caption = null;
  let original = null;
  let closeButton = null;
  let sizeButton = null;
  let objectUrl = "";
  let requestId = 0;
  let previousFocus = null;
  let loadController = null;
  let feedbackButton = null;
  let feedbackContext = null;
  let loadedBlob = null;
  let zoom = null;

  function releaseObjectUrl() {
    if (objectUrl) {
      urlApi.revokeObjectURL(objectUrl);
      objectUrl = "";
    }
  }

  function ensureOverlay() {
    if (overlay) {
      return;
    }
    // 复用生成图片预览的不透明样式，保证两类预览外观一致。
    overlay = document.createElement("div");
    overlay.className = "session-generated-image-preview-overlay console-image-preview-overlay";
    overlay.hidden = true;
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", t("图片预览"));

    const panel = document.createElement("section");
    panel.className = "session-generated-image-preview-panel";
    const toolbar = document.createElement("header");
    toolbar.className = "session-generated-image-preview-toolbar";
    caption = document.createElement("span");
    const actions = document.createElement("div");
    actions.className = "console-image-preview-actions";
    feedbackButton = document.createElement("button");
    feedbackButton.type = "button";
    iconAction(document, feedbackButton, "compare", t("对照与反馈"));
    feedbackButton.hidden = true;
    feedbackButton.addEventListener("click", () => {
      if (!loadedBlob || !feedbackContext || !onFeedback) return;
      const options = { blob: loadedBlob, context: feedbackContext, title: caption.textContent, trigger: previousFocus };
      close(); void onFeedback(options);
    });
    original = document.createElement("a");
    original.className = "console-image-preview-original";
    original.target = "_blank";
    original.rel = "noopener noreferrer";
    iconAction(document, original, "external", t("在新标签页打开原图"));
    original.hidden = true;
    sizeButton = document.createElement("button");
    sizeButton.type = "button";
    sizeButton.className = "console-image-preview-size";
    sizeButton.addEventListener("click", () => zoom.toggle());
    closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "session-generated-image-preview-close";
    iconAction(document, closeButton, "close", t("关闭预览"));
    closeButton.addEventListener("click", close);
    actions.append(feedbackButton, sizeButton, original, closeButton);
    toolbar.append(caption, actions);

    body = document.createElement("div");
    body.className = "session-generated-image-preview-body";
    zoom = createPreviewZoom(body, (zoomed) => {
      iconAction(document, sizeButton, zoomed ? "fit" : "original", t(zoomed ? "适应窗口" : "原始尺寸"));
      sizeButton.setAttribute("aria-pressed", String(zoomed));
      const image = body.querySelector("img");
      if (image) image.title = t(zoomed ? "点击适应窗口" : "点击查看原始尺寸");
    });
    // 点击图片在“适应窗口”和“原始尺寸”之间切换，原始尺寸下可滚动查看细节。
    body.addEventListener("click", (event) => {
      const image = event.target instanceof Element
        ? event.target.closest(".session-generated-image-preview-full")
        : null;
      if (!image) {
        return;
      }
      zoom.toggle(event);
    });
    panel.append(toolbar, body);
    overlay.append(panel);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) {
        close();
      }
    });
    document.body.append(overlay);
    // 捕获阶段处理 Esc 并阻断后续监听，避免一次 Esc 同时关闭预览和背后的面板。
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isOpen()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      }
      if (event.key === "Tab" && isOpen()) {
        const controls = [...overlay.querySelectorAll("button, a[href]")].filter((item) => !item.hidden && !item.disabled && item.getClientRects().length);
        const next = controls.indexOf(document.activeElement) + (event.shiftKey ? -1 : 1);
        if (next < 0 || next >= controls.length || !overlay.contains(document.activeElement)) {
          event.preventDefault(); controls[event.shiftKey ? controls.length - 1 : 0]?.focus();
        }
      }
    }, true);
  }

  function isOpen() {
    return Boolean(overlay && !overlay.hidden);
  }

  function close() {
    loadController?.abort();
    loadController = null;
    requestId += 1;
    loadedBlob = null;
    feedbackContext = null;
    releaseObjectUrl();
    if (!overlay) {
      return;
    }
    overlay.hidden = true;
    feedbackButton.hidden = true;
    feedbackButton.disabled = true;
    zoom.attach(null);
    body.replaceChildren();
    sizeButton.disabled = true;
    original.hidden = true;
    original.removeAttribute("href");
    document.body.classList.remove("session-generated-image-preview-open");
    const focusTarget = previousFocus;
    previousFocus = null;
    if (focusTarget?.isConnected) {
      focusTarget.focus({ preventScroll: true });
    }
  }

  function showImage(src, title) {
    const image = document.createElement("img");
    image.className = "session-generated-image-preview-full";
    image.alt = title;
    image.title = t("点击查看原始尺寸");
    image.addEventListener("error", () => {
      if (body.firstElementChild !== image) return;
      zoom.attach(null);
      body.textContent = t("图片加载失败");
      sizeButton.disabled = true;
    }, { once: true });
    image.src = src;
    body.replaceChildren(image);
    zoom.attach(image);
    sizeButton.disabled = false;
    original.href = src;
    original.hidden = false;
  }

  // src：可直接显示的地址（外链、Data URL）；load：需要认证读取时返回 Blob 的函数。
  async function open({ src = "", load = null, title = "", trigger = null, feedback = null } = {}) {
    ensureOverlay();
    close();
    const currentRequest = requestId + 1;
    requestId = currentRequest;
    previousFocus = trigger;
    feedbackContext = feedback;
    feedbackButton.hidden = !onFeedback || !feedback?.sessionId;
    feedbackButton.disabled = true;
    const label = String(title || "").trim() || t("图片");
    caption.textContent = label;
    caption.title = label;
    body.textContent = t("正在加载图片");
    overlay.hidden = false;
    document.body.classList.add("session-generated-image-preview-open");
    closeButton.focus();
    if (src) {
      showImage(src, label);
      return;
    }
    if (typeof load !== "function") {
      body.textContent = t("图片加载失败");
      return;
    }
    try {
      const controller = new AbortController();
      loadController = controller;
      const blob = await load(controller.signal);
      if (requestId !== currentRequest) {
        return;
      }
      objectUrl = urlApi.createObjectURL(blob);
      loadedBlob = blob;
      feedbackButton.disabled = false;
      showImage(objectUrl, label);
    } catch {
      if (requestId === currentRequest) {
        body.textContent = t("图片加载失败");
      }
    }
  }

  return { open, close, isOpen };
}
