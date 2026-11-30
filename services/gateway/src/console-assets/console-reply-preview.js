import { staticReplyHtml } from "./console-reply-preview-shell.js";
import { bindNativeDialogBackdrop, restoreOverlayFocus } from "./console-overlay.js?v=overlay-20261130";

const maxBytes = 256 * 1024;
export const startsHtmlDocument = source => /^\s*(?:<!doctype\s+html\b[^>]{0,256}>\s*)?<html(?=[\s>])/i.test(source);
export const completeHtmlDocument = source => startsHtmlDocument(source) && /<\/html\s*>\s*$/i.test(source) && withinHtmlBudget(source);
export function withinHtmlBudget(source) {
  return typeof source === "string" && source.length > 0 && source.length <= maxBytes
    && (source.length <= maxBytes / 3 || new TextEncoder().encode(source).length <= maxBytes);
}
export function closedHtmlFence(raw) {
  const open = /^ {0,3}(`{3,}|~{3,})[^\n]*\n/.exec(raw);
  if (!open) return false;
  const close = /\n {0,3}(`{3,}|~{3,})[ \t]*(?:\n)?$/.exec(raw);
  return !!close && close[1].startsWith(open[1]);
}
export function isHtmlFilePreview(path, text) {
  return /\.html?$/i.test(path || "") && withinHtmlBudget(text);
}
export function assistantAllowsHtml(view, fullContentLoaded = false) {
  return view.kind === "assistant" && !view.streaming && view.replyComplete !== false
    && (fullContentLoaded || (!view.textTruncated && !view.agentContent));
}

let active = null;
export function closeReplyPreview() {
  if (!active) return;
  const {dialog, trigger} = active;
  active = null;
  dialog.close();
  dialog.remove();
  if (trigger?.isConnected) trigger.focus();
}

export function openReplyPreview(source, trigger, t) {
  if (!withinHtmlBudget(source)) return;
  closeReplyPreview();
  const dialog = document.createElement("dialog");
  dialog.className = "reply-web-dialog";
  dialog.setAttribute("aria-label", t("网页预览"));
  const header = document.createElement("header"), title = document.createElement("strong");
  title.textContent = t("网页预览");
  const close = document.createElement("button");
  close.type = "button";
  close.title = t("关闭预览");
  close.setAttribute("aria-label", close.title);
  close.textContent = "×";
  close.addEventListener("click", closeReplyPreview);
  header.append(title, close);
  const frame = document.createElement("iframe");
  frame.title = t("网页预览");
  frame.setAttribute("sandbox", "");
  frame.referrerPolicy = "no-referrer";
  const theme = getComputedStyle(document.documentElement).colorScheme === "dark" ? "dark" : "light";
  dialog.append(header);
  try {
    frame.srcdoc = staticReplyHtml(source, theme);
    dialog.append(frame);
  } catch {
    const message = document.createElement("p");
    message.textContent = t("无法预览此网页，请查看源码。");
    dialog.append(message);
  }
  dialog.addEventListener("cancel", e => { e.preventDefault(); closeReplyPreview(); });
  bindNativeDialogBackdrop(dialog, closeReplyPreview);
  document.body.append(dialog);
  active = {dialog, trigger};
  dialog.showModal();
  close.focus();
}
