import { assertFeedbackImage, regionFromPoints, adjustImageRegion, comparisonSize,
  createImageFeedbackDraft, MAX_FEEDBACK_NOTE, MAX_FEEDBACK_IMAGE_BYTES } from "./console-image-feedback-model.js?v=console-image-feedback-20261020";
import { bindNativeDialogBackdrop, restoreOverlayFocus } from "./console-overlay.js?v=overlay-20261130";

export function createConsoleImageFeedback({ document, selectedSession, getCandidates, loadImage, addDraft, t = (text) => text }) {
  const view = document.defaultView;
  const dialog = document.createElement("dialog");
  dialog.className = "image-feedback-dialog";
  dialog.setAttribute("aria-labelledby", "imageFeedbackTitle");
  function node(tag, className = "", text = "") {
    const element = document.createElement(tag); element.className = className; element.textContent = text; return element;
  }
  function button(text, handler, className = "") {
    const element = node("button", `image-feedback-button ${className}`, t(text)); element.type = "button";
    element.addEventListener("click", handler); return element;
  }
  const header = node("header", "image-feedback-header");
  const title = node("h2", "", t("图片反馈")); title.id = "imageFeedbackTitle";
  const closeButton = button("关闭", close);
  header.append(title, closeButton);
  const filename = node("div", "image-feedback-filename");
  const choices = node("div", "image-feedback-choices");
  choices.setAttribute("role", "group"); choices.setAttribute("aria-label", t("选择参考图"));
  const toolbar = node("div", "image-feedback-toolbar");
  const mark = button("框选区域", () => {
    marking = !marking;
    if (marking && !region) region = regionFromPoints({ x: .25, y: .25 }, { x: .75, y: .75 }, target.width, target.height);
    renderBoard(); if (marking) board.focus({ preventScroll: true });
  });
  const clear = button("清除标注", () => { region = null; renderRegion(); });
  const zoom = button("原始尺寸", () => { actualSize = !actualSize; layout(); });
  toolbar.append(mark, clear, zoom);
  const stage = node("div", "image-feedback-stage");
  const board = node("div", "image-feedback-board"); board.tabIndex = 0;
  board.setAttribute("aria-label", t("当前图片标注区域"));
  board.setAttribute("aria-describedby", "imageFeedbackHint");
  const mask = node("div", "image-feedback-reference");
  const divider = node("div", "image-feedback-divider"); divider.setAttribute("aria-hidden", "true");
  const selection = node("div", "image-feedback-selection"); selection.setAttribute("aria-hidden", "true");
  const currentLabel = node("span", "image-feedback-current-label", t("当前图"));
  const referenceLabel = node("span", "image-feedback-reference-label", t("参考图"));
  stage.append(board);
  const sliderRow = node("label", "image-feedback-slider");
  const slider = node("input"); slider.type = "range"; slider.min = "0"; slider.max = "100"; slider.value = "50";
  slider.setAttribute("aria-label", t("图片对照分隔线"));
  slider.addEventListener("input", renderDivider);
  sliderRow.append(node("span", "", t("参考图")), slider, node("span", "", t("当前图")));
  const hint = node("p", "image-feedback-hint"); hint.id = "imageFeedbackHint";
  const form = node("form", "image-feedback-form");
  const label = node("label", "image-feedback-note-label", t("你希望怎样修改？"));
  const note = node("textarea", "image-feedback-note"); note.id = "imageFeedbackNote"; note.rows = 2;
  note.maxLength = MAX_FEEDBACK_NOTE; note.required = true; label.htmlFor = note.id;
  note.placeholder = t("例如：红框里的按钮再紧凑一点");
  const footer = node("footer", "image-feedback-footer");
  const status = node("span", "image-feedback-status"); status.setAttribute("role", "status");
  const submit = node("button", "image-feedback-button is-primary", t("加入草稿")); submit.type = "submit";
  footer.append(status, submit); form.append(label, note, footer);
  dialog.append(header, filename, choices, toolbar, stage, sliderRow, hint, form);
  document.body.append(dialog);
  let epoch = 0, referenceRequest = 0, sessionId = "", trigger = null, target = null, reference = null;
  let region = null, marking = false, actualSize = false, busy = false, referenceLoading = false, referenceFailed = false, pointer = null;
  let controller = null;
  const urls = new Set();
  const isCurrent = (ticket) => ticket === epoch && dialog.open && selectedSession()?.id === sessionId;
  function release(image) { if (image?.url) { view.URL.revokeObjectURL(image.url); urls.delete(image.url); } }
  function close() {
    epoch += 1; referenceRequest += 1; controller?.abort(); controller = null;
    for (const url of urls) view.URL.revokeObjectURL(url);
    urls.clear(); target = null; reference = null; pointer = null;
    board.replaceChildren(); mask.replaceChildren(); choices.replaceChildren(); note.value = "";
    if (dialog.open) dialog.close();
    const focus = trigger; trigger = null;
    if (focus?.isConnected) focus.focus({ preventScroll: true });
  }
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  bindNativeDialogBackdrop(dialog, close);
  // 捕获Esc，防止背后的文件阅读器或会话面板同时关闭。
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(); }
    if (event.key === "Tab") {
      const controls = [...dialog.querySelectorAll("button, input, textarea, [tabindex]")]
        .filter((item) => !item.disabled && item.getClientRects().length && item.tabIndex >= 0);
      const index = controls.indexOf(document.activeElement);
      if (index < 0 || (!event.shiftKey && index === controls.length - 1) || (event.shiftKey && index === 0)) {
        event.preventDefault(); controls[event.shiftKey ? controls.length - 1 : 0]?.focus();
      }
    }
  }, true);
  async function decode(blob, source, ticket) {
    if (!blob?.size || blob.size > MAX_FEEDBACK_IMAGE_BYTES) throw new Error("图片超过 10 MiB，无法添加反馈。");
    const url = view.URL.createObjectURL(blob); urls.add(url);
    const image = document.createElement("img"); image.src = url; image.draggable = false;
    try {
      await image.decode();
      const result = { blob, url, image, source: { ...source }, width: image.naturalWidth, height: image.naturalHeight };
      assertFeedbackImage(result);
      if (!isCurrent(ticket)) throw new DOMException("Session changed", "AbortError");
      return result;
    } catch (error) { view.URL.revokeObjectURL(url); urls.delete(url); throw error; }
  }
  function updateControls() {
    mark.disabled = !target || busy; zoom.disabled = !target || busy;
    clear.disabled = !region || busy; submit.disabled = !target || busy || referenceLoading || referenceFailed;
    note.disabled = busy;
    choices.querySelectorAll("button").forEach((item) => { item.disabled = busy; });
    mark.setAttribute("aria-pressed", String(marking));
    mark.textContent = t(marking ? "结束框选" : "框选区域");
    submit.textContent = t(busy ? "正在准备图片…" : "加入草稿");
  }
  async function chooseReference(source, control) {
    const ticket = epoch, request = ++referenceRequest;
    controller?.abort(); controller = new AbortController();
    release(reference); reference = null; referenceLoading = Boolean(source);
    referenceFailed = false;
    choices.querySelectorAll("button").forEach((item) => item.setAttribute("aria-pressed", String(item === control)));
    status.textContent = source ? t("正在加载图片") : "";
    if (source) marking = false;
    renderBoard();
    if (!source) return;
    let loaded;
    try {
      const blob = await loadImage(sessionId, source, controller.signal);
      if (request !== referenceRequest || !isCurrent(ticket)) return;
      loaded = await decode(blob, source, ticket);
      if (request !== referenceRequest || !isCurrent(ticket)) { release(loaded); return; }
      reference = loaded; status.textContent = "";
    } catch (error) {
      if (request !== referenceRequest || !isCurrent(ticket)) return;
      referenceFailed = true;
      status.textContent = t(error.name === "AbortError" ? "图片加载已取消" : "参考图加载失败，可点击重试或取消对照。");
    } finally {
      if (request === referenceRequest && isCurrent(ticket)) { referenceLoading = false; renderBoard(); }
    }
  }
  function renderDivider() {
    const value = Number(slider.value);
    mask.style.clipPath = `inset(0 ${100 - value}% 0 0)`;
    divider.style.left = `${value}%`;
    slider.setAttribute("aria-valuetext", `${t("参考图")} ${value}%`);
  }
  function layout() {
    if (!target) return;
    const dimensions = comparisonSize(target, marking ? null : reference);
    const scale = actualSize ? 1 : Math.min(1, Math.max(1, stage.clientWidth - 24) / dimensions.width,
      Math.max(1, stage.clientHeight - 24) / dimensions.height);
    board.style.width = `${dimensions.width * scale}px`; board.style.height = `${dimensions.height * scale}px`;
    for (const image of [target, reference].filter(Boolean)) {
      image.image.style.width = `${image.width * scale}px`; image.image.style.height = `${image.height * scale}px`;
    }
    zoom.textContent = t(actualSize ? "适应窗口" : "原始尺寸");
    zoom.setAttribute("aria-pressed", String(actualSize));
    renderRegion();
  }
  function renderRegion() {
    selection.hidden = !region || !target;
    if (region && target) {
      const dimensions = comparisonSize(target, marking ? null : reference);
      Object.assign(selection.style, { left: `${region.x / dimensions.width * 100}%`, top: `${region.y / dimensions.height * 100}%`,
        width: `${region.width / dimensions.width * 100}%`, height: `${region.height / dimensions.height * 100}%` });
    }
    clear.disabled = !region || busy;
    board.setAttribute("aria-label", `${t("当前图片标注区域")}${region ? ` · x ${region.x}, y ${region.y}, ${region.width} × ${region.height}` : ""}`);
  }
  function renderBoard() {
    if (!target) { updateControls(); return; }
    const comparing = Boolean(reference && !marking);
    board.classList.toggle("is-marking", marking);
    target.image.alt = t("当前图");
    board.replaceChildren(target.image);
    if (comparing) {
      reference.image.alt = t("参考图"); mask.replaceChildren(reference.image);
      board.append(mask, divider, referenceLabel);
    }
    board.append(selection, currentLabel);
    sliderRow.hidden = !comparing;
    hint.textContent = t(marking ? "拖动框选；方向键移动选区，Shift＋方向键调整大小。" : "选择参考图可拖动对照；框选区域后填写修改意见。");
    updateControls(); renderDivider(); layout();
  }
  function point(event) {
    const bounds = board.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
  }
  function dragDivider(event) {
    slider.value = String(Math.max(0, Math.min(100, Math.round(point(event).x * 100)))); renderDivider();
  }
  board.addEventListener("pointerdown", (event) => {
    if (!target || busy || event.button !== 0 || pointer) return;
    if (!marking && reference && event.target === divider) {
      event.preventDefault(); pointer = { id: event.pointerId, comparing: true };
      board.setPointerCapture(event.pointerId); dragDivider(event); return;
    }
    if (!marking) return;
    event.preventDefault(); pointer = { id: event.pointerId, start: point(event), previous: region };
    board.setPointerCapture(event.pointerId); board.focus({ preventScroll: true });
  });
  board.addEventListener("pointermove", (event) => {
    if (!pointer || event.pointerId !== pointer.id) return;
    if (pointer.comparing) { dragDivider(event); return; }
    region = regionFromPoints(pointer.start, point(event), target.width, target.height); renderRegion();
  });
  board.addEventListener("pointerup", (event) => {
    if (!pointer || event.pointerId !== pointer.id) return;
    if (pointer.comparing) dragDivider(event);
    else region = regionFromPoints(pointer.start, point(event), target.width, target.height);
    pointer = null; board.releasePointerCapture(event.pointerId); renderRegion();
  });
  board.addEventListener("pointercancel", () => { if (pointer && !pointer.comparing) region = pointer.previous; pointer = null; renderRegion(); });
  board.addEventListener("keydown", (event) => {
    if (!marking || !target || busy) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      region ||= regionFromPoints({ x: .25, y: .25 }, { x: .75, y: .75 }, target.width, target.height);
      region = adjustImageRegion(region, event.key, event.shiftKey, target.width, target.height); renderRegion();
    }
  });
  async function annotatedImage() {
    if (!region) return null;
    const scale = Math.min(1, 2048 / Math.max(target.width, target.height), Math.sqrt(3_000_000 / (target.width * target.height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(target.width * scale)); canvas.height = Math.max(1, Math.round(target.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(target.image, 0, 0, canvas.width, canvas.height);
    const box = [region.x * scale, region.y * scale, region.width * scale, region.height * scale];
    context.strokeStyle = "#ffffff"; context.lineWidth = 6; context.strokeRect(...box);
    context.strokeStyle = "#c62632"; context.lineWidth = 3; context.strokeRect(...box);
    try {
      return await new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob)
        : reject(new Error("标注图片生成失败，请重试。")), "image/jpeg", .92));
    } finally { canvas.width = 0; canvas.height = 0; }
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); if (!target || busy || referenceLoading || referenceFailed || !note.reportValidity()) return;
    const ticket = epoch; busy = true; status.textContent = ""; updateControls();
    try {
      const annotatedBlob = await annotatedImage();
      if (!isCurrent(ticket)) return;
      const draft = await createImageFeedbackDraft({ sessionId, target, reference, region, note: note.value, annotatedBlob });
      if (!isCurrent(ticket)) return;
      // 完整包准备成功才一次性加入草稿；关闭/切会话的过期异步结果不能写入输入框。
      addDraft(draft); close();
    } catch (error) {
      if (isCurrent(ticket)) status.textContent = t(error.message || "图片反馈准备失败，请重试。");
    } finally { if (isCurrent(ticket)) { busy = false; updateControls(); } }
  });
  const observer = new ResizeObserver(layout); observer.observe(stage);
  async function open({ blob, context, title: name, trigger: opener }) {
    close(); if (!context?.sessionId || selectedSession()?.id !== context.sessionId) return;
    const ticket = ++epoch; sessionId = context.sessionId; trigger = opener;
    region = null; marking = false; actualSize = false; busy = false; referenceLoading = false; referenceFailed = false; slider.value = "50";
    filename.textContent = name || t("当前图"); filename.title = name || "";
    status.textContent = t("正在加载图片"); hint.textContent = ""; sliderRow.hidden = true;
    updateControls(); dialog.showModal(); closeButton.focus();
    try {
      target = await decode(blob, context.source, ticket); status.textContent = "";
      const cancel = button("不对照", () => void chooseReference(null, cancel)); cancel.setAttribute("aria-pressed", "true"); choices.append(cancel);
      const sources = getCandidates(sessionId).filter((source) => (source.path || source.href) !== (context.source?.path || context.source?.href)).slice(-6);
      for (const source of sources) {
        const choice = button(source.title || t("图片"), () => void chooseReference(source, choice));
        choice.title = source.title || source.path || source.href; choice.setAttribute("aria-pressed", "false"); choices.append(choice);
      }
      choices.hidden = !sources.length; renderBoard();
    } catch (error) {
      if (isCurrent(ticket)) status.textContent = t(error.name === "EncodingError" ? "图片加载失败" : error.message || "图片加载失败");
    }
  }
  return { open, close, destroy() { close(); observer.disconnect(); dialog.remove(); } };
}
