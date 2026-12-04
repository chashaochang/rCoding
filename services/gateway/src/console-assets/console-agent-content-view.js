import {
  agentContentCanLoadMore,
  agentContentCanLoadTail,
  agentContentDisplayText,
  agentContentLoadedBytes,
  beginAgentContentPageRequest,
  completeAgentContentPageRequest,
  ensureAgentContentDisplay,
  failAgentContentPageRequest,
} from "./console-agent-content.js";
import { assistantAllowsHtml } from "./console-reply-preview.js";

export function createAgentContentViewController(options) {
  const {
    document,
    globalScope = globalThis,
    pageBytes,
    maxViewBytes,
    selectedSessionId,
    sessionTabFor,
    requestJson,
    requestBlob,
    t,
    tf,
    formatBytes,
    clearNode,
    el,
    renderMarkdown,
    renderAssistantMessageContent,
  } = options;

  function displayFor(view, reference) {
    const sessionId = String(view?.sessionId || selectedSessionId() || "").trim();
    const tab = sessionTabFor(sessionId);
    if (!tab || tab.id !== selectedSessionId()) {
      return null;
    }
    if (!(tab.agentContentDisplays instanceof Map)) {
      tab.agentContentDisplays = new Map();
    }
    return ensureAgentContentDisplay(tab.agentContentDisplays, reference);
  }

  function statusText(display) {
    const parts = [
      tf("已加载 {size}", { size: formatBytes(agentContentLoadedBytes(display)) }),
      tf("已保留 {size}", { size: formatBytes(display?.retainedBytes) }),
      tf("总计 {size}", { size: formatBytes(display?.totalBytes) }),
    ];
    if (Number(display?.omittedBytes || 0) > 0) {
      parts.push(tf("未保留 {size}", { size: formatBytes(display.omittedBytes) }));
    }
    if (display?.mode === "tail" && agentContentLoadedBytes(display) > 0) {
      parts.push(t("正在查看末尾"));
    }
    return parts.join(" · ");
  }

  function refreshPanels(contentRef) {
    document.querySelectorAll("[data-agent-content-ref]").forEach((node) => {
      if (
        node.dataset.agentContentRef === contentRef
        && typeof node.rcodingRenderAgentContent === "function"
      ) {
        node.rcodingRenderAgentContent();
      }
    });
  }

  async function loadPage(view, reference, mode = "more") {
    const display = displayFor(view, reference);
    const request = beginAgentContentPageRequest(display, {
      mode,
      pageBytes,
      maxViewBytes,
    });
    if (!display || !request) {
      return;
    }
    refreshPanels(display.contentRef);
    const params = new URLSearchParams({
      offset: String(request.offset),
      limit: String(request.limit),
    });
    try {
      const payload = await requestJson(
        `/sessions/${encodeURIComponent(view.sessionId)}/content/${encodeURIComponent(display.contentRef)}?${params.toString()}`,
      );
      completeAgentContentPageRequest(display, request, payload);
    } catch (error) {
      failAgentContentPageRequest(display, request, error);
    }
    refreshPanels(display.contentRef);
  }

  async function download(view, reference) {
    const display = displayFor(view, reference);
    if (!display || display.downloading) {
      return;
    }
    display.downloading = true;
    display.downloadError = "";
    refreshPanels(display.contentRef);
    try {
      const blob = await requestBlob(
        `/sessions/${encodeURIComponent(view.sessionId)}/content/${encodeURIComponent(display.contentRef)}/download`,
        { accept: "text/plain" },
      );
      const url = globalScope.URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = downloadName(view);
      anchor.click();
      globalScope.setTimeout(() => globalScope.URL.revokeObjectURL(url), 0);
    } catch (error) {
      display.downloadError = error instanceof Error ? error.message : t("下载内容失败");
    } finally {
      display.downloading = false;
      refreshPanels(display.contentRef);
    }
  }

  function downloadName(view) {
    const prefix = view?.label === "思考过程"
      ? "thinking"
      : view?.kind === "assistant"
        ? "answer"
        : "tool";
    const identifier = String(view?.itemId || view?.id || "content")
      .replace(/[^A-Za-z0-9._-]/g, "-")
      .slice(0, 80) || "content";
    return `${prefix}-${identifier}.txt`;
  }

  function contentText(display) {
    return agentContentDisplayText(display, {
      unloaded: t("…部分内容尚未加载…"),
      omitted: tf("…中间 {size} 未保留…", {
        size: formatBytes(display?.omittedBytes),
      }),
    });
  }

  function createPanel({ view, reference, fallbackText, renderText }) {
    const display = displayFor(view, reference);
    if (!display) {
      return null;
    }
    const panel = el("div", "agent-content-panel");
    panel.dataset.agentContentRef = display.contentRef;

    const render = () => {
      const current = displayFor(view, reference);
      if (!current) {
        return;
      }
      renderText(contentText(current) || fallbackText, current);
      clearNode(panel);
      panel.append(el("div", "agent-content-status", statusText(current)));
      if (current.error || current.downloadError) {
        panel.append(
          el("div", "agent-content-error", current.error || current.downloadError),
        );
      }

      const actions = el("div", "agent-content-actions");
      const hasLoadedPages = agentContentLoadedBytes(current) > 0;
      if (current.loading || agentContentCanLoadMore(current, maxViewBytes)) {
        const load = el(
          "button",
          "agent-content-action",
          current.loading
            ? t("正在加载...")
            : current.error
              ? t("重试加载")
              : hasLoadedPages
                ? t("继续加载")
                : t("加载内容"),
        );
        load.type = "button";
        load.disabled = current.loading;
        load.addEventListener("click", () => void loadPage(view, reference));
        actions.append(load);
      } else if (
        !current.loading
        && current.pages.length === 0
        && current.retainedBytes > 0
      ) {
        const load = el("button", "agent-content-action", t("加载内容"));
        load.type = "button";
        load.addEventListener("click", () => void loadPage(view, reference, "head"));
        actions.append(load);
      }

      if (current.retainedBytes > pageBytes) {
        const tail = el(
          "button",
          "agent-content-action",
          current.mode === "tail" ? t("从头查看") : t("查看末尾"),
        );
        tail.type = "button";
        tail.disabled = current.loading
          || (current.mode !== "tail" && !agentContentCanLoadTail(current, pageBytes));
        tail.addEventListener("click", () => void loadPage(
          view,
          reference,
          current.mode === "tail" ? "head" : "tail",
        ));
        actions.append(tail);
      }

      const downloadButton = el(
        "button",
        "agent-content-action",
        current.downloading
          ? t("正在下载...")
          : current.omittedBytes > 0
            ? t("下载已保留内容")
            : t("下载完整内容"),
      );
      downloadButton.type = "button";
      downloadButton.disabled = current.downloading;
      downloadButton.addEventListener("click", () => void download(view, reference));
      actions.append(downloadButton);
      panel.append(actions);

      const loadedBytes = agentContentLoadedBytes(current);
      if (loadedBytes >= maxViewBytes && loadedBytes < current.retainedBytes) {
        panel.append(el(
          "div",
          "agent-content-limit",
          tf("单次最多显示 {size}，可查看末尾或下载。", {
            size: formatBytes(maxViewBytes),
          }),
        ));
      }
    };
    panel.rcodingRenderAgentContent = render;
    render();
    return panel;
  }

  function appendAssistantContent(bubble, view) {
    const body = el("div", "agent-content-body");
    const display = displayFor(view, view.agentContent);
    const loadedText = display ? contentText(display) : "";
    const renderText = (text, current = display) => {
      clearNode(body);
      const complete = current?.totalBytes > 0 && current.omittedBytes === 0
        && agentContentLoadedBytes(current) === current.totalBytes;
      body.append(
        text && (text !== view.text || complete)
          ? renderMarkdown(text, {allowHtmlPreview: complete && assistantAllowsHtml(view, true)})
          : renderAssistantMessageContent(view),
      );
    };
    renderText(loadedText || view.text || "");
    bubble.append(body);
    if (view.textTruncated) bubble.append(el('div', 'agent-content-status', t(view.agentContent
      ? '正文较长，已显示预览' : '正文预览已截断，完整内容未保留')));
    if (!view.agentContent) {
      return;
    }
    const panel = createPanel({
      view,
      reference: view.agentContent,
      fallbackText: view.text || "",
      renderText,
    });
    if (panel) {
      bubble.append(panel);
    }
  }

  function appendDetailContent(item, detailBody, view, detail, fallbackText) {
    if (!detail?.agentContent) {
      return;
    }
    const panel = createPanel({
      view,
      reference: detail.agentContent,
      fallbackText,
      renderText: (text) => {
        if (detail.format === 'markdown') {
          clearNode(detailBody);
          detailBody.append(renderMarkdown(text || fallbackText));
        } else detailBody.textContent = text || fallbackText;
      },
    });
    if (panel) {
      item.append(panel);
    }
  }

  return {
    appendAssistantContent,
    appendDetailContent,
  };
}
