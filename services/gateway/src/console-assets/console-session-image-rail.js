import { sessionLocalFileHref } from "./console-file-link.js?v=console-file-preview-20261020";

export const SESSION_IMAGE_LIMIT = 6;
const MAX_VIEWS = 1000;
const MAX_TEXT = 128 * 1024;
const imagePath = /\.(?:png|jpe?g|gif|webp|avif|bmp)(?:[?#].*)?$/i;

// 每个已加载消息只在内容变化时提取；不枚举磁盘，也不读取更早历史。
export function createSessionImageCatalog() {
  let sessionKey = "";
  const cache = new Map();
  return function collect(views, session, origin) {
    const nextSessionKey = `${session?.id || ""}\n${session?.workspacePath || ""}`;
    if (sessionKey !== nextSessionKey) { cache.clear(); sessionKey = nextSessionKey; }
    if (!session?.id) return [];
    const result = [], seen = new Set();
    const stack = [...views.slice(-MAX_VIEWS)];
    let visited = 0;
    while (stack.length && visited++ < MAX_VIEWS && result.length < SESSION_IMAGE_LIMIT) {
      const view = stack.pop();
      if (!view) continue;
      if (view.kind === "stage") {
        stack.push(...(view.events || []).slice(-MAX_VIEWS));
        if (view.assistant) stack.push(view.assistant);
        continue;
      }
      const key = view.id || view;
      let entry = cache.get(key);
      if (!entry || entry.text !== view.text || entry.images !== view.images
        || entry.attachments !== view.attachments || entry.blocks !== view.contentBlocks) {
        const candidates = [];
        const add = (item) => {
          candidates.push({ ...item, messageId: String(view.id || ""), turnId: String(view.turnId || ""),
            key: item.path ? `path:${item.path}` : `href:${item.href}`,
            title: String(item.title || item.path?.split('/').at(-1) || item.href?.split('/').at(-1) || "").slice(0, 160) });
          if (candidates.length > SESSION_IMAGE_LIMIT) candidates.shift();
        };
        for (const image of (view.images || []).slice(-SESSION_IMAGE_LIMIT)) {
          if (image.relativePath) add({ path: image.relativePath, title: image.revisedPrompt });
        }
        for (const image of (view.attachments || []).slice(-SESSION_IMAGE_LIMIT)) {
          if (image.kind === "image" && image.relativePath) add({ path: image.relativePath, title: image.originalName || image.name });
        }
        const text = [view.text || "", ...(view.contentBlocks || []).slice(-12).map((block) => block.text || "")]
          .map((value) => String(value).slice(-MAX_TEXT)).join("\n").slice(-MAX_TEXT)
          .replace(/```[\s\S]*?(?:```|$)/g, "");
        for (const match of text.matchAll(/!?\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\)/g)) {
          const raw = match[2] || match[3];
          let decoded;
          try { decoded = decodeURIComponent(raw); } catch { continue; }
          if (!imagePath.test(decoded)) continue;
          const href = sessionLocalFileHref(raw, session.workspacePath, origin);
          if (href) add({ href, title: match[1] });
        }
        entry = { text: view.text, images: view.images, attachments: view.attachments,
          blocks: view.contentBlocks, candidates };
        cache.set(key, entry);
        if (cache.size > MAX_VIEWS) cache.delete(cache.keys().next().value);
      }
      for (const candidate of [...entry.candidates].reverse()) {
        // 相对 Markdown 链接与结构化生成图引用使用同一身份，避免重复缩略图。
        const identity = candidate.path || candidate.href?.replace(/^\.\//, "");
        if (seen.has(identity)) continue;
        seen.add(identity); result.push(candidate);
        if (result.length === SESSION_IMAGE_LIMIT) break;
      }
    }
    return result.reverse();
  };
}

export function createSessionImageRail({ host, stream, loadImage, openPreview, closePreview,
  documentRef = document, t = (text) => text, urlApi = URL }) {
  const catalog = createSessionImageCatalog();
  const rail = documentRef.createElement("aside");
  rail.className = "session-image-rail"; rail.hidden = true;
  rail.setAttribute("aria-label", t("会话图片"));
  const toggle = documentRef.createElement("button");
  toggle.type = "button"; toggle.className = "session-image-rail-toggle";
  toggle.setAttribute("aria-expanded", "false");
  const list = documentRef.createElement("div");
  list.id = "sessionImageRailList"; list.className = "session-image-rail-list";
  list.setAttribute("role", "group"); list.setAttribute("aria-label", t("会话图片"));
  toggle.setAttribute("aria-controls", list.id);
  rail.append(toggle, list); host.append(rail);
  let sessionId = "", signature = "", generation = 0, compact = true, expanded = false;
  let selectedKey = "", items = [], previewOwned = false, scrollFrame = 0;
  const records = new Map();
  const view = documentRef.defaultView;
  function release(record) {
    record.controller?.abort();
    if (record.url) urlApi.revokeObjectURL(record.url);
  }
  function reset() {
    generation += 1;
    for (const record of records.values()) release(record);
    records.clear(); list.replaceChildren(); signature = ""; expanded = false; selectedKey = "";
    items = []; rail.hidden = true; stream.classList.remove("has-image-rail");
    if (previewOwned) closePreview();
    previewOwned = false;
  }
  function layout() {
    compact = stream.getBoundingClientRect().width < 620;
    rail.classList.toggle("is-compact", compact);
    rail.classList.toggle("is-open", expanded);
    stream.classList.toggle("has-image-rail", items.length > 0 && !compact);
    list.hidden = compact && !expanded;
    toggle.setAttribute("aria-expanded", String(!list.hidden));
    if (!list.hidden) hydrate();
  }
  toggle.addEventListener("click", () => { expanded = !expanded; layout(); if (expanded) center(); });
  rail.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && expanded) {
      event.preventDefault(); event.stopPropagation(); expanded = false; layout(); toggle.focus();
      return;
    }
    const buttons = [...list.children];
    const index = buttons.indexOf(event.target.closest("button"));
    if (index < 0) return;
    const next = (event.key === "ArrowDown" || event.key === "ArrowRight") ? Math.min(index + 1, buttons.length - 1)
      : (event.key === "ArrowUp" || event.key === "ArrowLeft") ? Math.max(index - 1, 0)
        : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : -1;
    if (next >= 0) {
      event.preventDefault(); selectedKey = buttons[next].dataset.key; center(); buttons[next].focus({ preventScroll: true });
    }
  });
  function center() {
    const button = records.get(selectedKey)?.button;
    if (button && !list.hidden) {
      if (compact) list.scrollLeft = button.offsetLeft - list.clientWidth / 2 + button.offsetWidth / 2;
      else list.scrollTop = button.offsetTop - list.clientHeight / 2 + button.offsetHeight / 2;
    }
    scale();
  }
  function scale() {
    const middle = compact ? list.scrollLeft + list.clientWidth / 2 : list.scrollTop + list.clientHeight / 2;
    let nearest = null, distance = Infinity;
    for (const record of records.values()) {
      const position = compact ? record.button.offsetLeft + record.button.offsetWidth / 2
        : record.button.offsetTop + record.button.offsetHeight / 2;
      const delta = Math.abs(position - middle);
      record.button.style.setProperty("--image-scale", String(Math.max(0.62, 1 - delta / 380)));
      if (delta < distance) { nearest = record; distance = delta; }
    }
    if (nearest) selectedKey = nearest.item.key;
    for (const record of records.values()) record.button.setAttribute("aria-current", String(record.item.key === selectedKey));
  }
  list.addEventListener("scroll", () => {
    if (!scrollFrame) scrollFrame = view.requestAnimationFrame(() => { scrollFrame = 0; scale(); });
  }, { passive: true });
  list.addEventListener("wheel", (event) => {
    if (event.ctrlKey || !event.deltaY) return;
    if (compact) {
      const before = list.scrollLeft;
      list.scrollLeft += event.deltaY;
      if (before !== list.scrollLeft) { event.preventDefault(); return; }
    } else if ((event.deltaY < 0 && list.scrollTop > 0)
      || (event.deltaY > 0 && list.scrollTop < list.scrollHeight - list.clientHeight - 1)) return;
    // 卷轴到头后把滚动交还流水，避免鼠标停在侧边时页面像卡住。
    const before = stream.scrollTop;
    stream.scrollTop += event.deltaY;
    if (before !== stream.scrollTop) event.preventDefault();
  }, { passive: false });
  async function thumbnailBlob(blob) {
    if (!view.createImageBitmap) return blob;
    let bitmap;
    try {
      bitmap = await view.createImageBitmap(blob);
      const ratio = Math.min(1, 160 / bitmap.width, 120 / bitmap.height);
      const canvas = documentRef.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve) => canvas.toBlob((value) => resolve(value || blob), "image/webp", .8));
    } catch { return blob; } finally { bitmap?.close(); }
  }
  let active = 0;
  function hydrate() {
    if (list.hidden) return;
    for (const record of records.values()) {
      if (active >= 3) break;
      if (record.status !== "idle") continue;
      active += 1; record.status = "loading";
      record.controller = new AbortController(); const epoch = generation;
      record.visual.textContent = t("正在加载图片");
      Promise.resolve().then(() => loadImage(sessionId, record.item, record.controller.signal)).then(thumbnailBlob).then((blob) => {
        if (epoch !== generation || record.controller.signal.aborted || records.get(record.item.key) !== record) return;
        record.url = urlApi.createObjectURL(blob);
        const image = documentRef.createElement("img"); image.alt = record.item.title || t("图片");
        image.addEventListener("error", () => {
          if (record.controller.signal.aborted) return;
          if (record.url) urlApi.revokeObjectURL(record.url);
          record.url = ""; record.status = "failed"; record.visual.textContent = t("点击重试");
        }, { once: true });
        image.src = record.url; record.visual.replaceChildren(image); record.status = "ready";
      }).catch(() => {
        if (epoch !== generation || record.controller.signal.aborted) return;
        record.status = "failed"; record.visual.textContent = t("点击重试");
      }).finally(() => { active -= 1; hydrate(); });
    }
  }
  function update(session, views) {
    if (sessionId !== (session?.id || "")) { reset(); sessionId = session?.id || ""; }
    const next = catalog(views, session, view.location.origin);
    const nextSignature = JSON.stringify(next);
    items = next;
    rail.hidden = items.length === 0;
    toggle.textContent = `${t("图片")} · ${items.length}`;
    if (signature !== nextSignature) {
      signature = nextSignature;
      const wanted = new Set(items.map((item) => item.key));
      for (const [key, record] of records) if (!wanted.has(key)) { release(record); record.button.remove(); records.delete(key); }
      for (const item of items) {
        let record = records.get(item.key);
        if (!record) {
          const button = documentRef.createElement("button"); button.type = "button";
          button.className = "session-image-rail-item"; button.dataset.key = item.key;
          const visual = documentRef.createElement("span"); visual.className = "session-image-rail-visual";
          button.append(visual); record = { button, visual, item, status: "idle", url: "", controller: null };
          records.set(item.key, record);
          button.addEventListener("click", () => {
            if (record.status === "failed") { record.status = "idle"; hydrate(); return; }
            selectedKey = item.key; previewOwned = true;
            void openPreview({ title: record.item.title, trigger: button,
              feedback: { sessionId, source: { ...record.item } },
              load: (signal) => loadImage(sessionId, record.item, signal) });
          });
        }
        record.item = item; record.button.title = item.title || t("图片");
        record.button.setAttribute("aria-label", `${t("查看图片")} · ${item.title || t("图片")}`);
        list.append(record.button);
      }
      if (!wanted.has(selectedKey)) selectedKey = items.at(-1)?.key || "";
      layout(); view.requestAnimationFrame(center);
    } else layout();
  }
  const observer = new ResizeObserver(() => { const before = compact; layout(); if (before !== compact) center(); });
  observer.observe(stream);
  return { update, reset, images: (id) => id === sessionId ? items.map((item) => ({ ...item })) : [],
    destroy() { reset(); observer.disconnect(); if (scrollFrame) view.cancelAnimationFrame(scrollFrame); rail.remove(); } };
}
