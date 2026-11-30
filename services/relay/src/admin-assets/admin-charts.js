import { escapeHtml } from './admin-format.js';

const WIDTH = 720;
const HEIGHT = 220;
const PADDING = { top: 14, right: 14, bottom: 28, left: 76 };

/** 图表颜色取自 CSS 变量，切换深浅色后重新绘制即可跟随主题。 */
export function themeColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim() || '#2563eb';
}

export function renderLegend(element, series) {
  element.innerHTML = series.map((item) => `
    <span><i data-color="${escapeHtml(item.color)}"></i>${escapeHtml(item.label)}</span>
  `).join('');
  // CSP 禁止内联 style 属性，颜色通过 CSSOM 设置（不受 style-src 限制）。
  element.querySelectorAll('i[data-color]').forEach((swatch) => {
    swatch.style.background = themeColor(swatch.dataset.color);
  });
}

/** 分布条宽度同样通过 CSSOM 写入。 */
export function applyBarWidths(root) {
  root.querySelectorAll('.fill[data-share]').forEach((bar) => {
    bar.style.width = `${bar.dataset.share}%`;
  });
}

/**
 * 简单折线图：数据点固定（24/7/30/90 个），直接生成 SVG 字符串，不依赖图表库。
 * labelOf 负责把时间点格式化为横轴文字。
 */
export function drawLineChart(svg, points, series, { format, labelOf }) {
  const plotWidth = WIDTH - PADDING.left - PADDING.right;
  const plotHeight = HEIGHT - PADDING.top - PADDING.bottom;
  // 纵轴固定 4 段：先把每段步长取整到 1/2/5 × 10^n，再乘 4，保证刻度都是整数且不重复。
  const peak = Math.max(1, ...points.flatMap((point) =>
    series.map((item) => Number(point[item.key]) || 0)));
  const maximum = niceStep(peak / 4) * 4;
  const x = (index) => PADDING.left + (points.length <= 1 ? 0 : index / (points.length - 1) * plotWidth);
  const y = (value) => PADDING.top + plotHeight - (Number(value) || 0) / maximum * plotHeight;

  const grid = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const gridY = PADDING.top + plotHeight * ratio;
    return `<line x1="${PADDING.left}" y1="${gridY}" x2="${WIDTH - PADDING.right}" y2="${gridY}" class="grid-line" />
      <text x="${PADDING.left - 8}" y="${gridY + 4}" class="axis-label" text-anchor="end">${escapeHtml(format(maximum * (1 - ratio)))}</text>`;
  }).join('');

  const lines = series.map((item) => {
    const color = themeColor(item.color);
    const path = points.map((point, index) =>
      `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)} ${y(point[item.key]).toFixed(1)}`).join(' ');
    const area = `${path} L${x(points.length - 1).toFixed(1)} ${PADDING.top + plotHeight} L${x(0).toFixed(1)} ${PADDING.top + plotHeight} Z`;
    return `${item.fill ? `<path d="${area}" fill="${color}" class="area" />` : ''}
      <path d="${path}" stroke="${color}" class="series" />`;
  }).join('');

  const step = Math.max(1, Math.ceil(points.length / 6));
  const labels = points.map((point, index) => (
    index % step === 0 || index === points.length - 1
      ? `<text x="${x(index)}" y="${HEIGHT - 8}" class="axis-label" text-anchor="middle">${escapeHtml(labelOf(point))}</text>`
      : ''
  )).join('');

  svg.innerHTML = `${grid}${lines}${labels}`;
}

function niceStep(value) {
  if (value <= 1) return 1;
  const exponent = 10 ** Math.floor(Math.log10(value));
  const fraction = value / exponent;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * exponent;
}

export function renderDistribution(title, rows) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const body = rows.length === 0
    ? '<p class="dist-empty">暂无数据</p>'
    : `<ul class="dist-list">${rows.map((row) => {
      const share = total > 0 ? row.count / total : 0;
      return `<li>
        <span class="label" title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span>
        <span class="value">${row.count} · ${(share * 100).toFixed(0)}%</span>
        <span class="track"><span class="fill" data-share="${(share * 100).toFixed(1)}"></span></span>
      </li>`;
    }).join('')}</ul>`;
  return `<section><h3 class="dist-title">${escapeHtml(title)}</h3>${body}</section>`;
}
