import { consoleBranchSource } from "./console-session-branch.js?v=console-session-branch-20261014-schedule-recovery-20261020-handoff-20261119";

// 功能文案与视图同包加载，语言读取 Console 的统一状态，避免多份 i18n 模块产生独立语言状态。
const ENGLISH = {
  "分支到新聊天": "Branch to new chat",
  "创建分支": "Create branch",
  "沿用当前 Provider": "Keep current provider",
  "使用对话摘录": "Use excerpts",
  "原 Provider 未能整理上下文。可以把截至这条回复的对话摘录交给所选模型。": "The original provider could not summarize the chat. Use excerpts through this reply with the selected model instead.",
  "新聊天会带上截至这条回复的摘要，等你发言再继续。": "The new chat includes a summary through this reply and waits for your next message.",
  "没有可接手的 Provider，请先配置并启用模型。": "No provider is available to take over. Configure and enable a model first.",
  "所选 Provider 或模型不可用，请重新选择。": "The selected provider or model is unavailable. Choose another.",
  "此聊天不支持交给所选 Provider。": "This chat cannot be handed over to the selected provider.",
  "从这里分支": "Branch from here",
  "分支会话": "Branched chat",
  "正在创建分支…": "Creating branch…",
  "正在从「{title}」创建新聊天…": "Creating a new chat from “{title}”…",
  "新聊天已创建。": "New chat created.",
  "打开新聊天": "Open new chat",
  "分支自：{title}": "Branched from: {title}",
  "原聊天": "Original chat",
  "打开原聊天": "Open original chat",
  "正在打开原聊天…": "Opening original chat…",
  "与原聊天共用工作目录，文件修改会相互影响。": "Shares the original chat’s working directory. File changes affect both chats.",
  "已保留当前聊天和草稿，请先关闭一个标签页再打开。": "Your chat and drafts are preserved. Close a tab before opening this chat.",
  "原聊天已删除或不可用。": "The original chat was deleted or is unavailable.",
  "无法打开原聊天，请重试。": "Could not open the original chat. Try again.",
  "此会话暂不支持分支，请检查原 Provider 是否可用。": "Branching is unavailable for this chat. Check its original provider.",
  "请等第一轮回复完成后再分支。": "Wait for the first response to finish before branching.",
  "这轮回复尚未完成，请选择之前的回复。": "This response is still running. Choose an earlier response.",
  "这段历史缺少完整轮次记录，暂时无法分支，请刷新后重试。": "This history is missing complete turn records. Refresh and try again.",
  "会话历史过大，暂时无法创建分支。": "This chat history is too large to branch.",
  "会话文件超过分支容量，请整理后重试。": "This chat has too many files to copy. Reduce them and try again.",
  "会话文件含外部链接，暂时无法完整分支。": "This chat contains linked files that cannot be fully copied.",
  "正在创建其他分支，请稍后重试。": "Another branch is being created. Try again shortly.",
  "这次分支的历史位置已改变，请重新发起。": "The branching point changed. Start again.",
  "分支位置无效，请刷新后重试。": "This branching point is invalid. Refresh and try again.",
  "创建分支超时，请重试。": "Creating the branch timed out. Try again.",
  "当前 Gateway 不支持分支到新聊天，请升级后重试。": "This Gateway does not support chat branching. Upgrade and try again.",
  "未能创建分支，请重试。": "Could not create the branch. Try again.",
};

export function createConsoleBranchTranslator(getLocale, fallback = (text) => text) {
  const t = (source) => getLocale() === "en" && ENGLISH[source] ? ENGLISH[source] : fallback(source);
  return { t, tf: (source, values) => t(source).replace(/\{(\w+)\}/g, (match, key) => String(values[key] ?? match)) };
}

export function createConsoleBranchIcon(document) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(key, value);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M6 5v14M6 13h6a6 6 0 0 0 6-6V5m-4 4 4-4 4 4M3 19h6");
  svg.append(path);
  return svg;
}

export function createConsoleSessionBranchView({ document, controller, getSession, getLocale, t: fallback, sessionTitle }) {
  const { t, tf } = createConsoleBranchTranslator(getLocale, fallback);
  const notice = document.getElementById("sessionBranchNotice");
  const message = document.getElementById("sessionBranchNoticeMessage");
  const action = document.getElementById("sessionBranchNoticeAction");
  const close = document.getElementById("sessionBranchNoticeClose");
  const source = document.getElementById("sessionBranchSource");
  const sourceButton = document.getElementById("sessionBranchSourceButton");
  const sourceTitle = document.getElementById("sessionBranchSourceTitle");
  const sourceNote = document.getElementById("sessionBranchSourceNote");
  const sourceError = document.getElementById("sessionBranchSourceError");
  sourceButton.prepend(createConsoleBranchIcon(document));
  sourceButton.addEventListener("click", () => void controller.openSource(getSession()));
  close.addEventListener("click", () => controller.dismiss());
  action.addEventListener("click", () => {
    if (controller.snapshot().offerExcerpt) void controller.useExcerpt();
    else if (controller.snapshot().status === "error") void controller.retry();
    else void controller.openCreated();
  });

  function render() {
    const state = controller.snapshot();
    const session = getSession();
    const origin = consoleBranchSource(session);
    source.classList.toggle("hidden", !origin);
    if (origin) {
      const loading = state.sourceSessionId === session.id && state.sourceLoading;
      const label = tf("分支自：{title}", { title: origin.title || t("原聊天") });
      sourceTitle.textContent = label;
      sourceButton.title = label;
      sourceButton.setAttribute("aria-label", `${t(loading ? "正在打开原聊天…" : "打开原聊天")} · ${label}`);
      sourceButton.setAttribute("aria-busy", String(Boolean(loading)));
      sourceButton.disabled = Boolean(state.sourceLoading);
      sourceNote.textContent = origin.sharedWorkspace ? t("与原聊天共用工作目录，文件修改会相互影响。") : "";
      sourceNote.classList.toggle("hidden", !origin.sharedWorkspace);
      sourceError.textContent = state.sourceSessionId === session.id ? t(state.sourceError || "") : "";
      sourceError.classList.toggle("hidden", !sourceError.textContent);
    }
    const visible = state.status !== "idle" && !state.opened;
    notice.classList.toggle("hidden", !visible);
    notice.classList.toggle("risk", state.status === "error");
    notice.setAttribute("aria-busy", String(state.status === "creating"));
    const noticeText = state.status === "creating"
      ? tf("正在从「{title}」创建新聊天…", { title: sessionTitle(state.session) })
      : state.status === "error" ? t(state.error) : t("新聊天已创建。");
    // 会话实时刷新不能重置用户正在复制的提示选区。
    if (message.textContent !== noticeText) message.textContent = noticeText;
    action.classList.toggle("hidden", state.busy || !["error", "created"].includes(state.status));
    action.textContent = t(state.offerExcerpt ? "使用对话摘录" : state.status === "error" ? "重试" : "打开新聊天");
    close.classList.toggle("hidden", state.busy);
    close.setAttribute("aria-label", t("关闭"));
    close.title = t("关闭");
  }

  function syncButtons() {
    const { busy } = controller.snapshot();
    for (const button of document.querySelectorAll("[data-session-branch]")) {
      button.disabled = busy;
      button.title = t(busy ? "正在创建分支…" : "从这里分支");
      button.setAttribute("aria-label", button.title);
    }
    const menuAction = document.querySelector('[data-session-action="branch"]');
    if (menuAction) {
      menuAction.disabled = busy;
      menuAction.textContent = t(busy ? "正在创建分支…" : "分支到新聊天");
    }
  }
  return { t, render, syncButtons };
}
