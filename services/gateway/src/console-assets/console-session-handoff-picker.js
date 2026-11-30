import { bindNativeDialogBackdrop, restoreOverlayFocus } from "./console-overlay.js?v=overlay-20261130";

/** 只在用户主动分支时构造模型选项，选择过程不请求模型、不发聊天。 */
export function pickConsoleHandoffTarget(document, t, { native, targets, signal }) {
  if (signal.aborted) return Promise.resolve(null);
  const returnFocus = document?.activeElement || null;
  const node = (tag, text = "", className = "") => {
    const el = document.createElement(tag);
    el.textContent = text; el.className = className;
    return el;
  };
  const dialog = node("dialog", "", "handoff-dialog");
  const form = node("form", "", "session-action-dialog-card");
  const title = node("h3", t("分支到新聊天"));
  title.id = "sessionHandoffTitle"; dialog.setAttribute("aria-labelledby", title.id);
  const field = (name) => {
    const label = node("label", "", "field");
    const select = node("select"); label.append(node("span", name), select);
    return { label, select };
  };
  const provider = field("Provider"), model = field(t("模型"));
  const option = (select, value, label) => {
    const opt = node("option", label); opt.value = value; select.append(opt);
  };
  if (native) option(provider.select, "", t("沿用当前 Provider"));
  for (const p of targets) option(provider.select, p.providerConfigId, p.label || p.providerConfigId);
  const note = node("p", t("新聊天会带上截至这条回复的摘要，等你发言再继续。"), "session-action-dialog-message");
  const actions = node("footer", "", "session-action-dialog-actions");
  const cancel = node("button", t("取消"), "ghost-button"), create = node("button", t("创建分支"), "primary-button");
  cancel.type = "button"; create.type = "submit";
  actions.append(cancel, create); form.append(title, provider.label, model.label, note, actions); dialog.append(form);
  const sync = () => {
    const selected = targets.find(p => p.providerConfigId === provider.select.value);
    model.select.replaceChildren();
    model.label.classList.toggle("hidden", !selected); note.classList.toggle("hidden", !selected);
    for (const m of selected?.models?.slice(0, 256) ?? []) option(model.select, m.id, m.label || m.id);
    if (selected?.models.some(m => m.id === selected.defaultModel)) model.select.value = selected.defaultModel;
  };
  provider.select.addEventListener("change", sync); sync();
  return new Promise(resolve => {
    let result = null;
    const close = () => dialog.close();
    bindNativeDialogBackdrop(dialog, close);
    dialog.addEventListener("close", () => {
      signal.removeEventListener("abort", close);
      dialog.remove();
      restoreOverlayFocus(returnFocus);
      resolve(result);
    }, { once: true });
    cancel.addEventListener("click", close);
    form.addEventListener("submit", event => {
      event.preventDefault();
      result = provider.select.value ? { targetProviderConfigId: provider.select.value, model: model.select.value } : {};
      close();
    });
    document.body.append(dialog); dialog.showModal(); signal.addEventListener("abort", close, { once: true });
  });
}
