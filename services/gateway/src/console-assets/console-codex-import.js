import { bindNativeDialogBackdrop, restoreOverlayFocus } from "./console-overlay.js?v=overlay-20261130";

export function pickCodexImport({ requestJson, el, t }) {
  return new Promise((resolve) => {
    const returnFocus = el?.ownerDocument?.activeElement || globalThis.document?.activeElement || null;
    const dialog = el("dialog", "codex-import-dialog");
    dialog.setAttribute("aria-label", t("从 Codex 导入"));
    const form = el("div", "api-config-form");
    const source = el("select");
    for (const [value, label] of [["host", "Gateway 主机"], ["paste", "粘贴配置片段"]]) {
      const option = el("option", "", t(label)); option.value = value; source.append(option);
    }
    source.setAttribute("aria-label", t("配置来源"));
    const input = el("textarea"); input.hidden = true; input.rows = 5;
    input.placeholder = t("粘贴已移除密钥的 TOML 片段");
    input.setAttribute("aria-label", input.placeholder);
    const scan = el("button", "ghost-button", t("预览配置"));
    const list = el("select"); list.hidden = true; list.setAttribute("aria-label", "Provider");
    const detail = el("p", "subtle");
    detail.setAttribute("role", "status");
    const cancel = el("button", "ghost-button", t("取消"));
    const confirm = el("button", "primary-button", t("确认导入"));
    const actions = el("div", "api-config-actions"); actions.append(cancel, confirm);
    form.append(el("h2", "", t("从 Codex 导入")), source, input, scan, list, detail, actions);
    dialog.append(form); document.body.append(dialog);
    let choices = [], snapshot, generation = 0, saving = false;
    const reset = () => {
      generation++; choices = []; list.replaceChildren(); list.hidden = true;
      detail.textContent = ""; confirm.disabled = true; scan.disabled = false;
    };
    const show = () => {
      const row = choices[list.selectedIndex];
      confirm.disabled = !row || !!row.reason;
      detail.textContent = row ? [row.baseUrl, row.model, row.target !== row.key ? `${t("另存为")} ${row.target}` : "",
        row.reason || (row.hasKey ? t("同时导入此服务的密钥") : t("未导入密钥，可在导入后填写"))].filter(Boolean).join(" · ") : t("未发现自定义 Provider");
    };
    async function preview() {
      reset();
      const ticket = generation;
      snapshot = source.value === "paste" ? { toml: input.value } : {};
      scan.disabled = true;
      try {
        const data = await requestJson("/providers/codex-import/preview", { method: "POST", body: JSON.stringify(snapshot) });
        if (ticket !== generation) return;
        choices = data.candidates;
        for (const row of choices) list.append(el("option", "", `${row.displayName}${row.active ? ` (${t("当前")})` : ""}${row.reason ? ` · ${row.reason}` : ""}`));
        list.hidden = !choices.length; list.selectedIndex = Math.max(0, choices.findIndex(row => !row.reason)); show();
      } catch (error) { if (ticket === generation) detail.textContent = error.message; }
      finally { if (ticket === generation) scan.disabled = false; }
    }
    function finish(result) {
      generation++;
      dialog.close();
      dialog.remove();
      restoreOverlayFocus(returnFocus);
      resolve(result);
    }
    source.onchange = () => { reset(); input.hidden = source.value !== "paste"; if (input.hidden) void preview(); };
    input.oninput = reset; scan.onclick = preview; list.onchange = show;
    cancel.onclick = () => finish(null);
    dialog.oncancel = event => { event.preventDefault(); if (!saving) finish(null); };
    bindNativeDialogBackdrop(dialog, () => finish(null), { canDismiss: () => !saving });
    confirm.onclick = async () => {
      const row = choices[list.selectedIndex];
      if (!row || row.reason || saving) return;
      saving = true;
      for (const item of [source, input, scan, list, cancel, confirm]) item.disabled = true;
      try {
        const data = await requestJson("/providers/codex-import/confirm", { method: "POST",
          body: JSON.stringify({ ...snapshot, key: row.key, revision: row.revision }) });
        finish(data.config);
      } catch (error) {
        saving = false;
        for (const item of [source, input, list, cancel]) item.disabled = false;
        reset(); detail.textContent = error.message;
      }
    };
    dialog.showModal(); void preview();
  });
}
