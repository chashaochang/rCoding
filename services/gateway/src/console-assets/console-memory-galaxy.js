import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const CATEGORIES = [
  ["preference", "个人习惯", "var(--primary)"],
  ["resource", "服务器与服务", "var(--memory-resource)"],
  ["decision", "项目约定", "var(--memory-decision)"],
  ["experience", "经验", "var(--memory-experience)"],
  ["temporary", "近期事项", "var(--memory-temporary)"],
];
const LEVELS = { core: "核心", important: "重要", normal: "一般" };
const PAGE_SIZE = 200;
const MAX_LINKS_PER_NODE = 2;
const MAX_TOTAL_LINKS = 140;
const SVG_NS = "http://www.w3.org/2000/svg";

function hash(value) {
  let n = 2166136261;
  for (const c of String(value || "")) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return n >>> 0;
}

/** 提取中英文关键词/技术标识，用于计算星点之间的真实语义关联。 */
function extractTokens(entry) {
  const raw = `${entry.subject || ""} ${(entry.aliases || []).join(" ")}`.toLowerCase();
  const tokens = new Set();
  for (const match of raw.matchAll(/[a-z][a-z0-9_.-]{1,32}/g)) tokens.add(match[0]);
  for (const match of raw.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const seg = match[0];
    if (seg.length <= 4) tokens.add(seg);
    else {
      for (let i = 0; i < seg.length - 1 && tokens.size < 24; i += 1) {
        tokens.add(seg.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

/** 固定种子保持翻页/刷新位置稳定；距离表示展示层级，不表示事实可信度。 */
export function layoutMemoryGalaxy(items) {
  return items.slice(0, PAGE_SIZE).map((entry) => {
    const category = Math.max(0, CATEGORIES.findIndex(([key]) => key === entry.kind));
    const seed = hash(entry.id);
    const level = Object.hasOwn(LEVELS, entry.importance) ? entry.importance : "normal";
    const radius = { core: 18, important: 30, normal: 42 }[level] + ((seed % 1000) / 1000 - 0.5) * 7;
    const angle = (-126 + category * 72 + ((Math.floor(seed / 1000) % 1000) / 1000 - 0.5) * 58) * Math.PI / 180;
    return {
      ...entry,
      importance: level,
      x: 50 + Math.cos(angle) * radius,
      y: 51 + Math.sin(angle) * radius * 0.9,
      color: CATEGORIES[category][2],
    };
  });
}

/**
 * 计算记忆星点之间的真实关联连线（星座关系）：
 * 同项目(+3)、共享关键词/别名(+2/词)、同类型且邻近(+1)，每个星点最多保留 2 条最强关联，
 * 总边数封顶 140 条，确保 200 星点下渲染仍流畅清晰。
 */
export function computeMemoryGalaxyLinks(laidOut) {
  if (!Array.isArray(laidOut) || laidOut.length < 2) return [];
  const tokenSets = laidOut.map(extractTokens);
  const scored = [];
  for (let i = 0; i < laidOut.length; i += 1) {
    const a = laidOut[i];
    const ta = tokenSets[i];
    for (let j = i + 1; j < laidOut.length; j += 1) {
      const b = laidOut[j];
      let score = 0;
      if (a.projectId && a.projectId === b.projectId) score += 3;
      let shared = 0;
      for (const token of ta) {
        if (tokenSets[j].has(token)) {
          shared += 1;
          if (shared >= 3) break;
        }
      }
      score += shared * 2;
      if (a.kind === b.kind && score > 0) score += 1;
      if (score < 2) {
        // 同分类核心/重要记忆且距离较近时构成柔和星座骨架。
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (a.kind === b.kind && dist < 18 && (a.importance !== "normal" || b.importance !== "normal")) {
          score = 1.5;
        }
      }
      if (score >= 1.5) scored.push({ from: a, to: b, score, shared });
    }
  }
  scored.sort((left, right) => right.score - left.score);
  const degree = new Map();
  const links = [];
  for (const edge of scored) {
    if (links.length >= MAX_TOTAL_LINKS) break;
    const da = degree.get(edge.from.id) || 0;
    const db = degree.get(edge.to.id) || 0;
    if (da >= MAX_LINKS_PER_NODE || db >= MAX_LINKS_PER_NODE) continue;
    degree.set(edge.from.id, da + 1);
    degree.set(edge.to.id, db + 1);
    links.push(edge);
  }
  return links;
}

export function createMemoryGalaxy({ parent, topActionsSlot = null, requestJson, onSelect, documentRef, windowRef }) {
  const make = (tag, cls, text) => {
    const el = documentRef.createElement(tag);
    el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const makeSvg = (tag, cls) => {
    const el = documentRef.createElementNS ? documentRef.createElementNS(SVG_NS, tag) : documentRef.createElement(tag);
    if (cls) el.setAttribute("class", cls);
    return el;
  };
  const button = (text, action, cls = "galaxy-control") => {
    const el = make("button", cls, text);
    el.type = "button";
    el.addEventListener("click", action);
    return el;
  };

  const shell = make("section", "memory-galaxy");
  shell.setAttribute("aria-label", t("记忆星系"));
  parent.append(shell);

  // 多层深空背景：双星云光晕 + 闪烁星尘，纯 CSS 动画、不占主线程。
  const sky = make("div", "galaxy-sky");
  sky.setAttribute("aria-hidden", "true");
  sky.append(make("div", "galaxy-nebula galaxy-nebula-a"), make("div", "galaxy-nebula galaxy-nebula-b"));
  for (let i = 0; i < 84; i += 1) {
    const star = make("i", "galaxy-dust");
    const seed = hash(`dust-${i}`);
    const delay = ((seed % 40) / 10).toFixed(1);
    const dur = (2.8 + (seed % 34) / 10).toFixed(1);
    star.setAttribute(
      "style",
      `left:${(seed % 10000) / 100}%;top:${(Math.floor(seed / 10000) % 10000) / 100}%;opacity:${0.16 + (seed % 45) / 100};--twinkle-delay:${delay}s;--twinkle-dur:${dur}s`,
    );
    sky.append(star);
  }
  shell.append(sky);

  const header = make("header", "galaxy-header");
  const categories = make("div", "galaxy-categories");
  categories.setAttribute("role", "group");
  categories.setAttribute("aria-label", t("记忆分类"));
  const tools = make("div", "galaxy-search-tools");
  const search = make("input", "galaxy-search");
  search.type = "search";
  search.maxLength = 200;
  search.placeholder = t("寻找一段记忆…");
  search.setAttribute("aria-label", t("搜索星系记忆"));
  tools.append(search);
  header.append(categories, tools);
  if (topActionsSlot) header.append(topActionsSlot);
  shell.append(header);

  const stage = make("div", "galaxy-stage");
  stage.setAttribute("aria-label", t("记忆分布，可用方向键切换星点"));
  shell.append(stage);

  const space = make("div", "galaxy-space");
  stage.append(space);
  for (let index = 0; index < 3; index += 1) {
    const orbit = make("div", `galaxy-orbit galaxy-orbit-${index}`);
    orbit.setAttribute("aria-hidden", "true");
    space.append(orbit);
  }
  const linksSvg = makeSvg("svg", "galaxy-links");
  linksSvg.setAttribute("viewBox", "0 0 100 100");
  linksSvg.setAttribute("preserveAspectRatio", "none");
  linksSvg.setAttribute("aria-hidden", "true");
  space.append(linksSvg);

  const center = button("", () => { kind = ""; search.value = ""; offset = 0; resetView(); void load(); }, "galaxy-center");
  center.setAttribute("aria-label", t("返回完整记忆星系"));
  center.title = t("返回完整记忆星系");
  const avatar = make("span", "galaxy-avatar");
  avatar.setAttribute("aria-hidden", "true");
  avatar.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" focusable="false">
    <path d="M12 6a3 3 0 0 0-5.7-1.3A3.5 3.5 0 0 0 4 11a4 4 0 0 0 2.5 7.5A3 3 0 0 0 12 19V6Z"/>
    <path d="M12 6a3 3 0 0 1 5.7-1.3A3.5 3.5 0 0 1 20 11a4 4 0 0 1-2.5 7.5A3 3 0 0 1 12 19"/>
    <path d="M8 8c0 2-1 3-3 3m11-3c0 2 1 3 3 3M8 15c2 0 4 2 4 4m4-4c-2 0-4 2-4 4"/>
  </svg>`;
  center.append(avatar);
  space.append(center);

  const stars = make("div", "galaxy-stars");
  space.append(stars);

  const feedback = make("p", "galaxy-feedback");
  feedback.setAttribute("role", "status");
  shell.append(feedback);

  const footer = make("div", "galaxy-footer");
  const summary = make("div", "galaxy-summary");
  const count = make("span", "galaxy-count", t("正在读取记忆"));
  const status = make("span", "galaxy-status", t("后台自动整理"));
  summary.append(count, status);
  footer.append(summary);

  const zoomTools = make("div", "galaxy-zoom");
  zoomTools.append(button("−", () => zoom(-0.2)), button(t("复位"), () => resetView()), button("＋", () => zoom(0.2)));
  zoomTools.children[0].setAttribute("aria-label", t("缩小星系"));
  zoomTools.children[2].setAttribute("aria-label", t("放大星系"));
  footer.append(zoomTools);

  const pager = make("div", "galaxy-pagination");
  const pageText = make("span", "");
  const prev = button(t("上一片"), () => { offset = Math.max(0, offset - PAGE_SIZE); void load(); });
  const next = button(t("下一片"), () => { offset += PAGE_SIZE; void load(); });
  pager.append(prev, pageText, next);
  footer.append(pager);
  shell.append(footer);

  let active = false;
  let sequence = 0;
  let timer = 0;
  let offset = 0;
  let kind = "";
  let scale = 1;
  let panX = 0;
  let panY = 0;
  let drag;
  let counts = {};
  let total = 0;
  let activeTotal = 0;
  let lastItems = [];
  let activeLabel = null;
  let adjacency = new Map();
  let starNodes = new Map();
  let linkNodes = [];

  const categoryButtons = [["", "全部", "var(--primary)"], ...CATEGORIES].map(([key, label, color]) => {
    const item = button(t(label), () => {
      kind = kind === key ? "" : key;
      offset = 0;
      windowRef.clearTimeout(timer);
      timer = 0;
      renderCategories();
      void load();
    }, "galaxy-category");
    item.setAttribute("style", `--star-color:${color}`);
    item.dataset.kind = key;
    categories.append(item);
    return { key, label, item };
  });

  function transform() {
    space.setAttribute("style", `transform:translate(${panX}px,${panY}px) scale(${scale})`);
    placeActiveLabel();
  }
  function resetView() { scale = 1; panX = 0; panY = 0; transform(); }
  function zoom(delta) { scale = Math.max(0.75, Math.min(2.8, scale + delta)); transform(); }

  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target?.closest?.("button")) return;
    drag = { id: event.pointerId, x: event.clientX - panX, y: event.clientY - panY };
    stage.setPointerCapture?.(event.pointerId);
  });
  stage.addEventListener("pointermove", (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    panX = Math.max(-900, Math.min(900, event.clientX - drag.x));
    panY = Math.max(-600, Math.min(600, event.clientY - drag.y));
    transform();
  });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) {
    stage.addEventListener(ev, () => { drag = undefined; });
  }
  stage.addEventListener("wheel", (event) => {
    if (!active) return;
    event.preventDefault();
    zoom(event.deltaY < 0 ? 0.14 : -0.14);
  }, { passive: false });

  stars.addEventListener("keydown", (event) => {
    if (!["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const nodes = [...stars.children];
    const current = nodes.indexOf(documentRef.activeElement);
    if (!nodes.length) return;
    event.preventDefault();
    const index = event.key === "Home"
      ? 0
      : event.key === "End"
        ? nodes.length - 1
        : (current + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1) + nodes.length) % nodes.length;
    nodes[index].focus();
  });

  search.addEventListener("input", () => {
    sequence += 1;
    windowRef.clearTimeout(timer);
    offset = 0;
    timer = windowRef.setTimeout(() => { timer = 0; if (active) void load(); }, 250);
  });

  function renderCategories() {
    for (const { key, label, item } of categoryButtons) {
      item.textContent = `${t(label)} ${key ? counts[key] || 0 : activeTotal}`;
      item.setAttribute("aria-pressed", String(kind === key));
    }
  }
  renderCategories();

  function highlightNeighborhood(memoryId) {
    const hasTarget = Boolean(memoryId);
    space.classList?.toggle("is-highlighting", hasTarget);
    const neighbors = hasTarget ? (adjacency.get(memoryId) || new Set()) : new Set();
    for (const [id, node] of starNodes) {
      node.classList?.toggle("is-active", id === memoryId);
      node.classList?.toggle("is-neighbor", neighbors.has(id));
    }
    for (const line of linkNodes) {
      const hit = hasTarget && (line.dataset.from === memoryId || line.dataset.to === memoryId);
      line.classList?.toggle("is-active", hit);
    }
  }

  function placeActiveLabel() {
    if (!active || !activeLabel || !stage.clientWidth) return;
    const label = activeLabel.querySelector(".galaxy-star-label");
    const bounds = stage.getBoundingClientRect();
    label.style.setProperty("--label-x", "0px");
    label.style.setProperty("--label-y", "0px");
    label.style.setProperty("--label-width", `${Math.min(260, (bounds.width - 8) / scale)}px`);
    const box = label.getBoundingClientRect();
    const point = activeLabel.getBoundingClientRect();
    const x = Math.max(bounds.left + 4 - box.left, Math.min(0, bounds.right - 4 - box.right));
    const y = box.bottom > bounds.bottom - 4
      ? Math.max(bounds.top + 4 - box.top, point.top - 4 - box.bottom)
      : Math.max(0, bounds.top + 4 - box.top);
    label.style.setProperty("--label-x", `${x / scale}px`);
    label.style.setProperty("--label-y", `${y / scale}px`);
  }

  const resizeObserver = windowRef.ResizeObserver ? new windowRef.ResizeObserver(placeActiveLabel) : null;
  resizeObserver?.observe(stage);

  function render() {
    activeLabel = null;
    stars.replaceChildren();
    linksSvg.replaceChildren();
    adjacency = new Map();
    starNodes = new Map();
    linkNodes = [];

    const laidOut = layoutMemoryGalaxy(lastItems);
    const links = computeMemoryGalaxyLinks(laidOut);

    count.textContent = tf("{count} 段有效记忆", { count: activeTotal.toLocaleString() });

    for (const edge of links) {
      const line = makeSvg("line", "galaxy-link");
      line.setAttribute("x1", String(edge.from.x.toFixed(2)));
      line.setAttribute("y1", String(edge.from.y.toFixed(2)));
      line.setAttribute("x2", String(edge.to.x.toFixed(2)));
      line.setAttribute("y2", String(edge.to.y.toFixed(2)));
      line.dataset.from = edge.from.id;
      line.dataset.to = edge.to.id;
      linksSvg.append(line);
      linkNodes.push(line);

      if (!adjacency.has(edge.from.id)) adjacency.set(edge.from.id, new Set());
      if (!adjacency.has(edge.to.id)) adjacency.set(edge.to.id, new Set());
      adjacency.get(edge.from.id).add(edge.to.id);
      adjacency.get(edge.to.id).add(edge.from.id);
    }

    for (const entry of laidOut) {
      const star = button("", (event) => onSelect(entry.id, event.currentTarget), `galaxy-star galaxy-star-${entry.importance}`);
      star.dataset.memoryId = entry.id;
      star.setAttribute("style", `left:${entry.x}%;top:${entry.y}%;--star-color:${entry.color}`);
      star.setAttribute("aria-label", tf("{subject}，{level}记忆", { subject: entry.subject, level: t(LEVELS[entry.importance]) }));
      for (const ev of ["pointerenter", "focus"]) {
        star.addEventListener(ev, () => {
          activeLabel = star;
          highlightNeighborhood(entry.id);
          placeActiveLabel();
        });
      }
      star.addEventListener("pointerleave", () => {
        if (activeLabel === star && documentRef.activeElement !== star) {
          activeLabel = null;
          highlightNeighborhood(null);
        }
      });
      star.addEventListener("blur", () => {
        if (activeLabel === star && !star.matches?.(":hover")) {
          activeLabel = null;
          highlightNeighborhood(null);
        }
      });
      star.append(make("span", "galaxy-star-dot"), make("span", "galaxy-star-label", entry.subject));
      stars.append(star);
      starNodes.set(entry.id, star);
    }

    pager.hidden = total <= PAGE_SIZE;
    prev.disabled = offset === 0;
    next.disabled = offset + PAGE_SIZE >= total;
    pageText.textContent = `${offset + (lastItems.length ? 1 : 0)}–${offset + lastItems.length} / ${total}`;
    renderCategories();
  }

  async function load() {
    active = true;
    const request = ++sequence;
    feedback.textContent = "";
    stars.setAttribute("aria-busy", "true");
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (kind) params.set("kind", kind);
    if (search.value.trim()) params.set("query", search.value.trim());
    try {
      const page = await requestJson(`/memory/graph?${params}`);
      if (!active || request !== sequence) return;
      counts = page.counts || {};
      total = page.total || 0;
      activeTotal = page.activeTotal || 0;
      lastItems = page.items || [];
      if (!lastItems.length && offset > 0) {
        offset = 0;
        return load();
      }
      render();
    } catch (error) {
      if (active && request === sequence) feedback.textContent = error?.message || t("记忆暂时无法读取，请稍后刷新。");
    } finally {
      if (request === sequence) stars.removeAttribute("aria-busy");
    }
  }

  function deactivate() {
    active = false;
    sequence += 1;
    windowRef.clearTimeout(timer);
    timer = 0;
    drag = undefined;
    activeLabel = null;
    highlightNeighborhood(null);
  }

  return {
    shell,
    load,
    deactivate,
    setVisible(visible) { shell.hidden = !visible; },
    setMode(mode) {
      status.dataset.mode = mode;
      status.textContent = mode === "automatic" ? t("后台自动整理") : mode === "off" ? t("自动记忆已暂停") : t("手动记忆");
    },
    reset() {
      deactivate();
      resizeObserver?.disconnect();
      shell.remove();
    },
  };
}
