const MAX_MESSAGE_CONTEXT_ITEMS = 5;

function cleanText(value) {
  return String(value || "").trim();
}

function cleanSize(value) {
  const size = Number(value);
  return Number.isFinite(size) && size > 0 ? Math.round(size) : 0;
}

function pathTail(value) {
  const path = cleanText(value).replaceAll("\\", "/");
  return path.split("/").filter(Boolean).at(-1) || t("文件");
}

export function normalizeMessageAttachments(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const relativePath = cleanText(item.relativePath);
      const name = cleanText(item.originalName || item.name) || pathTail(relativePath);
      return {
        name,
        kind: cleanText(item.kind) === "image" ? "image" : "file",
        size: cleanSize(item.size),
        relativePath,
        mimeType: cleanText(item.mimeType),
      };
    })
    .filter((item) => item.name || item.relativePath)
    .slice(0, MAX_MESSAGE_CONTEXT_ITEMS);
}

export function normalizeMessageWorkspaceFileRefs(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  const seenPaths = new Set();
  const result = [];
  for (const item of value) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const path = cleanText(item.path);
    if (!path || seenPaths.has(path)) {
      continue;
    }
    seenPaths.add(path);
    result.push({
      name: cleanText(item.name) || pathTail(path),
      path,
      size: cleanSize(item.size),
    });
    if (result.length >= MAX_MESSAGE_CONTEXT_ITEMS) {
      break;
    }
  }
  return result;
}

export function messageContextSignature(view) {
  return JSON.stringify({
    attachments: Array.isArray(view?.attachments) ? view.attachments : [],
    workspaceFileRefs: Array.isArray(view?.workspaceFileRefs)
      ? view.workspaceFileRefs
      : [],
  });
}

export function readableFileSize(value) {
  const size = cleanSize(value);
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${Math.round(size / 1024)} KB`;
  }
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function appendFileItem(document, parent, item, options = {}) {
  const row = document.createElement("div");
  row.className = `session-message-file${options.reference ? " reference" : ""}`;
  const name = document.createElement("strong");
  name.textContent = options.reference ? `@ ${item.path}` : item.name;
  name.title = options.reference ? item.path : item.name;
  const size = document.createElement("span");
  size.textContent = readableFileSize(item.size);
  row.append(name, size);
  parent.append(row);
}

function appendImageItem(document, parent, attachment, loadImage, openPreview) {
  const figure = document.createElement("figure");
  figure.className = "session-message-image is-loading";
  const preview = document.createElement("div");
  preview.className = "session-message-image-preview";
  preview.textContent = t("正在加载图片");
  const caption = document.createElement("figcaption");
  caption.textContent = `${attachment.name} · ${readableFileSize(attachment.size)}`;
  caption.title = attachment.name;
  figure.append(preview, caption);
  parent.append(figure);

  void Promise.resolve(loadImage(attachment.relativePath))
    .then((blob) => {
      if (!preview.isConnected) {
        return;
      }
      const image = document.createElement("img");
      const urlApi = document.defaultView?.URL || globalThis.URL;
      const objectUrl = urlApi.createObjectURL(blob);
      image.alt = attachment.name;
      if (typeof openPreview === "function") {
        // 缩略图的 blob URL 加载后即释放，大图预览按附件路径重新读取。
        const showPreview = () => openPreview({
          title: attachment.name,
          trigger: image,
          source: { path: attachment.relativePath },
          load: () => loadImage(attachment.relativePath),
        });
        image.tabIndex = 0;
        image.dataset.imagePreview = "";
        image.title = t("点击查看大图");
        image.addEventListener("click", showPreview);
        image.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            showPreview();
          }
        });
      }
      image.onload = () => urlApi.revokeObjectURL(objectUrl);
      image.onerror = () => {
        urlApi.revokeObjectURL(objectUrl);
        figure.classList.remove("is-loading");
        figure.classList.add("is-failed");
        preview.textContent = t("图片加载失败");
      };
      image.src = objectUrl;
      preview.replaceChildren(image);
      figure.classList.remove("is-loading");
    })
    .catch(() => {
      if (!preview.isConnected) {
        return;
      }
      figure.classList.remove("is-loading");
      figure.classList.add("is-failed");
      preview.textContent = t("图片加载失败");
    });
}

export function appendSessionMessageContext({ document, bubble, view, loadImage, openPreview = null }) {
  const attachments = Array.isArray(view?.attachments) ? view.attachments : [];
  const references = Array.isArray(view?.workspaceFileRefs)
    ? view.workspaceFileRefs
    : [];
  if (attachments.length === 0 && references.length === 0) {
    return;
  }

  const context = document.createElement("div");
  context.className = "session-message-context";
  for (const reference of references) {
    appendFileItem(document, context, reference, { reference: true });
  }

  const images = attachments.filter(
    (attachment) => attachment.kind === "image" && attachment.relativePath,
  );
  if (images.length > 0) {
    const grid = document.createElement("div");
    grid.className = "session-message-image-grid";
    for (const image of images) {
      appendImageItem(document, grid, image, loadImage, openPreview);
    }
    context.append(grid);
  }

  for (const attachment of attachments) {
    if (attachment.kind === "image" && attachment.relativePath) {
      continue;
    }
    appendFileItem(document, context, attachment);
  }
  bubble.append(context);
}
import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
