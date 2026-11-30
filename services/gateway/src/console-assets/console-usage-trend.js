const LABEL_WIDTH = 56;
const LABEL_GAP = 8;
const BAR_GAP = 4;
const POINT_LIMIT = 30;
const PLOT_HEIGHT = 144;

// 标签使用固定宽度，首尾向内对齐；中间只留下与相邻标签至少相隔8px的刻度。
export function usageTrendLabelIndices(count, width) {
  count = Math.min(POINT_LIMIT, Math.max(0, Math.floor(count)));
  if (!count || width <= 0) return [];
  if (count === 1 || width < LABEL_WIDTH * 2 + LABEL_GAP) return [0];
  const barWidth = Math.max(0, (width - BAR_GAP * (count - 1)) / count);
  const indices = [0];
  let previousEnd = LABEL_WIDTH;
  for (let i = 1; i < count - 1; i += 1) {
    const center = barWidth / 2 + i * (barWidth + BAR_GAP);
    const start = center - LABEL_WIDTH / 2;
    const end = center + LABEL_WIDTH / 2;
    if (start < previousEnd + LABEL_GAP || end > width - LABEL_WIDTH - LABEL_GAP) continue;
    indices.push(i);
    previousEnd = end;
  }
  indices.push(count - 1);
  return indices;
}

export function usageTrendTokens(point) {
  const value = Number(point.rawTokens ?? point.tokens ?? point.effectiveTokens ?? 0);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function usageTrendScale(maximum) {
  if (!Number.isFinite(maximum) || maximum <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(maximum));
  const step = [1, 2, 5, 10].find((value) => value * unit >= maximum);
  return step * unit;
}

export function formatUsageTrendTokens(value) {
  const millions = value / 1_000_000;
  // 图表统一百万Token单位，小用量保留有效精度，避免被舍入成零。
  const precision = millions > 0 && millions < 1
    ? Math.min(6, Math.max(2, 2 - Math.floor(Math.log10(millions)))) : 2;
  return `${Number(millions.toFixed(precision))}M`;
}

export function createUsageTrendRenderer({ el, clearNode, emptyState, t, formatFullNumber, formatHourLabel }) {
  const layouts = new Map();
  let observer;
  function updateLabels(layout) {
    const width = Math.max(layout.minimumWidth, layout.width - 48);
    const visible = new Set(usageTrendLabelIndices(layout.labels.length, width));
    layout.labels.forEach((label, index) => {
      label.hidden = !visible.has(index);
      label.style.visibility = label.hidden ? "hidden" : "visible";
    });
    // 柱顶数字只标注峰值和有足够空间的时间刻度，完整数值始终保留在明细中。
    const slot = (width + BAR_GAP) / layout.values.length;
    layout.values.forEach((label, index) => {
      label.hidden = index !== layout.peak && (!visible.has(index) || Math.abs(index - layout.peak) * slot < 64);
    });
  }
  return function renderTrendInto(target, rawPoints) {
    const tableOpen = target.querySelector("details")?.open === true;
    clearNode(target);
    let layout = layouts.get(target);
    if (!layout) {
      layout = { width: 0, labels: [], values: [], minimumWidth: 0, peak: 0 };
      layouts.set(target, layout);
      // 折叠统计区展开时再响应实际宽度，不轮询、不重复注册观察器。
      const Observer = target.ownerDocument.defaultView.ResizeObserver;
      if (!observer && Observer) observer = new Observer((entries) => {
        for (const entry of entries) {
          const item = layouts.get(entry.target);
          if (item) { item.width = entry.contentRect.width; updateLabels(item); }
        }
      });
      observer?.observe(target);
    }
    layout.labels = [];
    layout.values = [];
    const points = Array.isArray(rawPoints) ? rawPoints.slice(-POINT_LIMIT) : [];
    if (!points.length) { target.append(emptyState(t("暂无 token 趋势"))); return; }
    const tokens = points.map(usageTrendTokens);
    const maximum = Math.max(...tokens);
    const scale = usageTrendScale(maximum);
    layout.peak = tokens.indexOf(maximum);
    layout.minimumWidth = Math.max(120, points.length * 28 - BAR_GAP);
    const locale = target.ownerDocument.documentElement.lang || undefined;
    const timeFormat = new Intl.DateTimeFormat(locale,
      { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    const detail = el("div", "trend-point-detail");
    detail.setAttribute("role", "status");
    const chart = el("div", "trend-chart");
    const axis = el("div", "trend-y-axis");
    axis.setAttribute("aria-hidden", "true");
    for (const value of [scale, scale / 2, 0]) axis.append(el("span", "", formatUsageTrendTokens(value)));
    const viewport = el("div", "trend-viewport");
    const plot = el("div", "trend-plot");
    plot.style.minWidth = `${layout.minimumWidth}px`;
    viewport.append(plot);
    chart.append(axis, viewport);
    const details = el("details", "trend-table-details");
    details.open = tableOpen;
    details.append(el("summary", "", t("详情")));
    const table = el("table", "trend-table");
    const caption = el("caption", "", t("Token 趋势"));
    const head = el("thead");
    const headRow = el("tr");
    for (const text of [t("时间"), "Token"]) {
      const cell = el("th", "", text);
      cell.scope = "col";
      headRow.append(cell);
    }
    head.append(headRow);
    const body = el("tbody");
    table.append(caption, head, body);
    details.append(table);
    target.append(detail, chart, details);
    points.forEach((point, index) => {
      const value = tokens[index];
      const item = el("button", `trend-bar${index === layout.peak ? " peak" : ""}`);
      item.type = "button";
      const pointLabel = point.label || formatHourLabel(point.hour);
      const timestamp = Date.parse(point.key || "");
      const fullLabel = Number.isFinite(timestamp) ? timeFormat.format(timestamp) : pointLabel;
      const description = `${fullLabel} · ${formatFullNumber(value)} Token`;
      item.setAttribute("aria-label", description);
      const inspect = () => {
        if (detail.textContent !== description) detail.textContent = description;
        plot.querySelector(".is-selected")?.classList.remove("is-selected");
        item.classList.add("is-selected");
      };
      item.addEventListener("pointerenter", inspect);
      item.addEventListener("focus", inspect);
      item.addEventListener("click", inspect);
      const fill = el("span", "trend-bar-fill");
      fill.setAttribute("aria-hidden", "true");
      // 不设最小柱高：零值不画柱，小值也不能伪装成固定的8px用量。
      const height = (value / scale) * PLOT_HEIGHT;
      fill.style.height = `${height}px`;
      const amount = el("span", "trend-value", formatUsageTrendTokens(value));
      amount.style.bottom = `${height + 28}px`;
      amount.setAttribute("aria-hidden", "true");
      const label = el("span", "trend-label", pointLabel);
      label.setAttribute("aria-hidden", "true");
      if (index === 0) item.classList.add("is-first");
      if (index === points.length - 1) item.classList.add("is-last");
      layout.labels.push(label);
      layout.values.push(amount);
      item.append(fill, amount, label);
      plot.append(item);
      const row = el("tr");
      row.append(el("td", "", fullLabel), el("td", "", formatFullNumber(value)));
      body.append(row);
      if (index === layout.peak) {
        detail.textContent = `${t("峰值")} · ${description}`;
        item.classList.add("is-selected");
      }
    });
    updateLabels(layout);
  };
}
