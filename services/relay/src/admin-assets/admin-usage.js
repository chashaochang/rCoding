import { applyBarWidths, drawLineChart, renderDistribution, renderLegend } from './admin-charts.js';
import { formatDay, formatNumber, formatPercent, statCards } from './admin-format.js';

const ACTIVE_SERIES = [
  { key: 'gatewayActive', label: 'Gateway', color: 'primary', fill: true },
  { key: 'appActive', label: 'App', color: 'violet' },
];
const NEW_SERIES = [
  { key: 'gatewayNew', label: 'Gateway', color: 'primary', fill: true },
  { key: 'appNew', label: 'App', color: 'violet' },
];

export function renderUsage(usage) {
  const { gateway, app } = usage;
  document.querySelector('#usage-stats').innerHTML = statCards([
    { label: 'Gateway 日活', value: formatNumber(gateway.dau), detail: `周活 ${formatNumber(gateway.wau)} · 月活 ${formatNumber(gateway.mau)}` },
    { label: 'App 日活', value: formatNumber(app.dau), detail: `周活 ${formatNumber(app.wau)} · 月活 ${formatNumber(app.mau)}` },
    { label: 'Gateway 累计', value: formatNumber(gateway.total), detail: `区间新增 ${formatNumber(gateway.newInRange)}` },
    { label: 'App 累计', value: formatNumber(app.total), detail: `区间新增 ${formatNumber(app.newInRange)}` },
    { label: 'Gateway 7 日留存', value: formatPercent(gateway.retention7d), detail: `30 日留存 ${formatPercent(gateway.retention30d)}` },
    { label: 'App 7 日留存', value: formatPercent(app.retention7d), detail: `30 日留存 ${formatPercent(app.retention30d)}` },
    { label: 'Gateway 最新版覆盖', value: formatPercent(gateway.latestVersionShare), detail: gateway.latestVersion || '—' },
    { label: 'App 最新版覆盖', value: formatPercent(app.latestVersionShare), detail: app.latestVersion || '—' },
    { label: '开启 Relay', value: formatPercent(gateway.relayEnabledShare), detail: '最近 7 天活跃' },
    { label: '实际使用', value: formatPercent(gateway.usedShare7d), detail: '最近 7 天有会话' },
  ]);

  const labelOf = (point) => formatDay(point.day);
  renderLegend(document.querySelector('#legend-usage-active'), ACTIVE_SERIES);
  drawLineChart(document.querySelector('#chart-usage-active'), usage.daily, ACTIVE_SERIES, {
    format: (value) => formatNumber(Math.round(value)),
    labelOf,
  });
  renderLegend(document.querySelector('#legend-usage-new'), NEW_SERIES);
  drawLineChart(document.querySelector('#chart-usage-new'), usage.daily, NEW_SERIES, {
    format: (value) => formatNumber(Math.round(value)),
    labelOf,
  });

  const d = usage.distributions;
  document.querySelector('#dist-gateway').innerHTML = [
    renderDistribution('版本', d.gatewayVersion),
    renderDistribution('操作系统', d.gatewayOs),
    renderDistribution('CPU', d.gatewayCpu),
    renderDistribution('架构', d.gatewayArch),
    renderDistribution('内存', d.gatewayMemory),
    renderDistribution('运行环境', d.gatewayRuntime),
  ].join('');
  document.querySelector('#dist-app').innerHTML = [
    renderDistribution('版本', d.appVersion),
    renderDistribution('平台', d.appPlatform),
    renderDistribution('系统版本', d.appOs),
    renderDistribution('品牌', d.appBrand),
    renderDistribution('机型', d.appModel),
  ].join('');
  applyBarWidths(document.querySelector('#dist-gateway'));
  applyBarWidths(document.querySelector('#dist-app'));
}
