function cleanText(value) {
  return String(value || "").trim();
}

function readableImageSize(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) {
    return "";
  }
  if (size < 1024) {
    return `${Math.round(size)} B`;
  }
  if (size < 1024 * 1024) {
    return `${Math.round(size / 1024)} KB`;
  }
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function imageIdentity(image) {
  return cleanText(image?.imageId || image?.sha256 || image?.relativePath);
}

function imageLabel(image, index) {
  return cleanText(image?.revisedPrompt) || tf("生成图片 {index}", { index: index + 1 });
}

function cancelledError() {
  const error = new Error(t("图片任务已取消"));
  error.name = "AbortError";
  return error;
}

export function generatedImageViewSignature(view) {
  if (view?.kind !== "generated-image") {
    return "";
  }
  return JSON.stringify({
    sessionId: cleanText(view.sessionId),
    turnId: cleanText(view.turnId),
    images: Array.isArray(view.images)
      ? view.images.map((image) => [
          imageIdentity(image),
          cleanText(image.relativePath),
          cleanText(image.mimeType),
          Number(image.byteSize || 0),
          cleanText(image.revisedPrompt),
        ])
      : [],
  });
}

export function createSessionGeneratedImageController({
  document,
  loadImage,
  openImagePreview = null,
  maxConcurrent = 3,
  urlApi = document?.defaultView?.URL || globalThis.URL,
}) {
  const concurrency = Math.max(1, Math.floor(Number(maxConcurrent) || 3));
  const queue = [];
  const sessionEpochs = new Map();
  const objectUrlsBySession = new Map();
  let activeCount = 0;
  let globalEpoch = 0;
  let previewRequestId = 0;
  let previewSessionId = "";
  let previewObjectUrl = "";
  let previewPreviousFocus = null;
  let previewOverlay = null;
  let previewBody = null;
  let previewCaption = null;

  function sessionEpoch(sessionId) {
    return sessionEpochs.get(sessionId) || 0;
  }

  function isJobCurrent(job) {
    return job.globalEpoch === globalEpoch
      && job.sessionEpoch === sessionEpoch(job.sessionId);
  }

  function drainQueue() {
    while (activeCount < concurrency && queue.length > 0) {
      const job = queue.shift();
      if (!isJobCurrent(job)) {
        job.reject(cancelledError());
        continue;
      }
      activeCount += 1;
      Promise.resolve()
        .then(job.task)
        .then((value) => {
          if (!isJobCurrent(job)) {
            throw cancelledError();
          }
          job.resolve(value);
        })
        .catch(job.reject)
        .finally(() => {
          activeCount -= 1;
          drainQueue();
        });
    }
  }

  function schedule(sessionId, task) {
    return new Promise((resolve, reject) => {
      queue.push({
        sessionId,
        sessionEpoch: sessionEpoch(sessionId),
        globalEpoch,
        task,
        resolve,
        reject,
      });
      drainQueue();
    });
  }

  function trackObjectUrl(sessionId, blob) {
    const objectUrl = urlApi.createObjectURL(blob);
    if (!objectUrlsBySession.has(sessionId)) {
      objectUrlsBySession.set(sessionId, new Set());
    }
    objectUrlsBySession.get(sessionId).add(objectUrl);
    return objectUrl;
  }

  function releaseObjectUrl(sessionId, objectUrl) {
    if (!objectUrl) {
      return;
    }
    urlApi.revokeObjectURL(objectUrl);
    const urls = objectUrlsBySession.get(sessionId);
    urls?.delete(objectUrl);
    if (urls?.size === 0) {
      objectUrlsBySession.delete(sessionId);
    }
  }

  function releaseSessionObjectUrls(sessionId) {
    const urls = objectUrlsBySession.get(sessionId);
    if (!urls) {
      return;
    }
    for (const objectUrl of urls) {
      urlApi.revokeObjectURL(objectUrl);
    }
    objectUrlsBySession.delete(sessionId);
  }

  function ensurePreview() {
    if (previewOverlay) {
      return;
    }
    previewOverlay = document.createElement("div");
    previewOverlay.className = "session-generated-image-preview-overlay";
    previewOverlay.hidden = true;
    previewOverlay.setAttribute("role", "dialog");
    previewOverlay.setAttribute("aria-modal", "true");
    previewOverlay.setAttribute("aria-label", t("图片预览"));

    const panel = document.createElement("section");
    panel.className = "session-generated-image-preview-panel";
    const toolbar = document.createElement("header");
    toolbar.className = "session-generated-image-preview-toolbar";
    previewCaption = document.createElement("span");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "session-generated-image-preview-close";
    close.title = t("关闭预览");
    close.setAttribute("aria-label", t("关闭预览"));
    close.textContent = "×";
    close.addEventListener("click", closePreview);
    toolbar.append(previewCaption, close);

    previewBody = document.createElement("div");
    previewBody.className = "session-generated-image-preview-body";
    panel.append(toolbar, previewBody);
    previewOverlay.append(panel);
    previewOverlay.addEventListener("click", (event) => {
      if (event.target === previewOverlay) {
        closePreview();
      }
    });
    document.body.append(previewOverlay);
  }

  function closePreview() {
    previewRequestId += 1;
    if (previewObjectUrl) {
      releaseObjectUrl(previewSessionId, previewObjectUrl);
      previewObjectUrl = "";
    }
    previewSessionId = "";
    if (previewOverlay) {
      previewOverlay.hidden = true;
    }
    document.body.classList.remove("session-generated-image-preview-open");
    const focusTarget = previewPreviousFocus;
    previewPreviousFocus = null;
    if (focusTarget?.isConnected) {
      focusTarget.focus({ preventScroll: true });
    }
  }

  async function openPreview(view, image, trigger) {
    if (openImagePreview) {
      return openImagePreview({ title: cleanText(image.revisedPrompt) || t("生成图片"), trigger,
        feedback: { sessionId: view.sessionId, source: { path: image.relativePath, messageId: view.id, turnId: view.turnId } },
        load: () => loadImage(view, cleanText(image.relativePath)) });
    }
    ensurePreview();
    closePreview();
    const sessionId = cleanText(view.sessionId);
    const requestId = previewRequestId + 1;
    previewRequestId = requestId;
    previewSessionId = sessionId;
    previewPreviousFocus = trigger;
    previewCaption.textContent = cleanText(image.revisedPrompt) || t("生成图片");
    previewBody.textContent = t("正在加载图片");
    previewOverlay.hidden = false;
    document.body.classList.add("session-generated-image-preview-open");
    previewOverlay.querySelector(".session-generated-image-preview-close")?.focus();
    try {
      const blob = await schedule(
        sessionId,
        () => loadImage(view, cleanText(image.relativePath)),
      );
      if (previewRequestId !== requestId || previewSessionId !== sessionId) {
        return;
      }
      previewObjectUrl = trackObjectUrl(sessionId, blob);
      const element = document.createElement("img");
      element.className = "session-generated-image-preview-full";
      element.alt = cleanText(image.revisedPrompt) || t("生成图片");
      element.src = previewObjectUrl;
      previewBody.replaceChildren(element);
    } catch (error) {
      if (error?.name === "AbortError" || previewRequestId !== requestId) {
        return;
      }
      previewBody.textContent = t("图片加载失败");
    }
  }

  function hydrateThumbnail({ button, caption, image, index, preview, view }) {
    const sessionId = cleanText(view.sessionId);
    const label = imageLabel(image, index);
    button.disabled = true;
    button.classList.add("is-loading");
    button.classList.remove("is-failed");
    preview.textContent = t("正在加载图片");
    caption.textContent = [label, readableImageSize(image.byteSize)].filter(Boolean).join(" · ");
    button.onclick = null;

    void schedule(
      sessionId,
      () => loadImage(view, cleanText(image.relativePath)),
    ).then((blob) => {
      if (!button.isConnected) {
        return;
      }
      const objectUrl = trackObjectUrl(sessionId, blob);
      const element = document.createElement("img");
      element.alt = label;
      element.addEventListener("load", () => releaseObjectUrl(sessionId, objectUrl), { once: true });
      element.addEventListener("error", () => {
        releaseObjectUrl(sessionId, objectUrl);
        showFailure();
      }, { once: true });
      element.src = objectUrl;
      preview.replaceChildren(element);
      button.disabled = false;
      button.classList.remove("is-loading");
      button.onclick = () => void openPreview(view, image, button);
    }).catch((error) => {
      if (!button.isConnected) {
        return;
      }
      // 切换会话取消的任务若缩略图仍在页面上（如缓存标签页复用 DOM），不能停在“加载中”，改为可点击重试。
      if (error?.name === "AbortError") {
        button.disabled = false;
        button.classList.remove("is-loading");
        preview.textContent = t("点击重试");
        button.onclick = () => hydrateThumbnail({ button, caption, image, index, preview, view });
        return;
      }
      showFailure();
    });

    function showFailure() {
      if (!button.isConnected) {
        return;
      }
      button.disabled = false;
      button.classList.remove("is-loading");
      button.classList.add("is-failed");
      preview.textContent = t("图片加载失败");
      caption.textContent = t("点击重试");
      button.onclick = () => hydrateThumbnail({ button, caption, image, index, preview, view });
    }
  }

  function render(view) {
    const container = document.createElement("div");
    container.className = "session-generated-image-content";
    const grid = document.createElement("div");
    grid.className = "session-generated-image-grid";
    const images = Array.isArray(view?.images) ? view.images : [];
    images.forEach((image, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "session-generated-image-card";
      button.title = imageLabel(image, index);
      const preview = document.createElement("span");
      preview.className = "session-generated-image-thumbnail";
      const caption = document.createElement("span");
      caption.className = "session-generated-image-caption";
      button.append(preview, caption);
      grid.append(button);
      hydrateThumbnail({ button, caption, image, index, preview, view });
    });
    container.append(grid);
    return container;
  }

  function disposeSession(sessionId = "") {
    if (sessionId) {
      sessionEpochs.set(sessionId, sessionEpoch(sessionId) + 1);
    } else {
      globalEpoch += 1;
    }
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      if (!sessionId || queue[index].sessionId === sessionId) {
        const [job] = queue.splice(index, 1);
        job.reject(cancelledError());
      }
    }
    if (sessionId) {
      releaseSessionObjectUrls(sessionId);
    } else {
      for (const activeSessionId of [...objectUrlsBySession.keys()]) {
        releaseSessionObjectUrls(activeSessionId);
      }
    }
    if (!sessionId || previewSessionId === sessionId) {
      closePreview();
    }
  }

  // 捕获阶段处理并阻断后续 Esc 监听，避免一次 Esc 同时关闭预览和背后的面板。
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && previewOverlay && !previewOverlay.hidden) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closePreview();
    }
  }, true);

  return {
    closePreview,
    disposeSession,
    render,
  };
}
import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
