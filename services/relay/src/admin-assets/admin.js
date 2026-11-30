import { drawLineChart, renderLegend } from './admin-charts.js';
import {
  escapeHtml,
  formatBytes,
  formatDateTime,
  formatDay,
  formatDuration,
  formatNumber,
  formatPercent,
  formatTime,
  statCards,
} from './admin-format.js';
import { renderUsage } from './admin-usage.js';

const SESSION_KEY = 'relay-admin-token';
const VIEW_KEY = 'relay-admin-view';
const adminToken = sessionStorage.getItem(SESSION_KEY)?.trim() || '';

const message = document.querySelector('#message');
const updatedAt = document.querySelector('#updated-at');
const refreshButton = document.querySelector('#refresh');
const gatewayRows = document.querySelector('#gateways');
const gatewaySearch = document.querySelector('#gateway-search');

const state = {
  view: ['overview', 'users', 'gateways'].includes(sessionStorage.getItem(VIEW_KEY))
    ? sessionStorage.getItem(VIEW_KEY)
    : 'overview',
  analyticsRange: '24h',
  usageRange: '30d',
  loading: false,
  gateways: [],
  analytics: null,
  usage: null,
};

function redirectToLogin() {
  sessionStorage.removeItem(SESSION_KEY);
  window.location.replace('/admin/login');
}

async function api(path, options = {}) {
  const response = await fetch(`/admin/api${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${adminToken}`,
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) {
    redirectToLogin();
    throw Object.assign(new Error('admin_unauthorized'), { code: 'admin_unauthorized' });
  }
  if (!response.ok) {
    throw Object.assign(new Error(body.error || `HTTP ${response.status}`), {
      code: body.error || 'relay_admin_request_failed',
    });
  }
  return body;
}

/** 只加载当前视图需要的数据，30 秒自动刷新时也不会拉取用不到的接口。 */
async function load() {
  if (state.loading) return;
  state.loading = true;
  refreshButton.disabled = true;
  try {
    if (state.view === 'overview') {
      const [summary, analytics] = await Promise.all([
        api('/summary'),
        api(`/analytics?range=${state.analyticsRange}`),
      ]);
      state.analytics = analytics;
      renderOverview(summary, analytics);
      updatedAt.textContent = `更新于 ${formatTime(analytics.generatedAt)}`;
    } else if (state.view === 'users') {
      state.usage = await api(`/usage?range=${state.usageRange}`);
      renderUsage(state.usage);
      updatedAt.textContent = `更新于 ${formatTime(state.usage.generatedAt)}`;
    } else {
      const list = await api('/gateways');
      state.gateways = list.gateways;
      renderGateways();
      updatedAt.textContent = `更新于 ${formatTime(new Date())}`;
    }
    message.textContent = '';
  } catch (error) {
    if (error?.code !== 'admin_unauthorized') {
      message.textContent = error?.code?.endsWith('_unavailable')
        ? '统计数据暂时不可用，请稍后刷新'
        : '数据更新失败，请稍后重试';
    }
  } finally {
    state.loading = false;
    refreshButton.disabled = false;
  }
}

const REQUEST_SERIES = [
  { key: 'requestCount', label: '请求', color: 'primary', fill: true },
  { key: 'errorCount', label: '错误', color: 'red' },
];
const STATUS_SERIES = [
  { key: 'status2xx', label: '2xx', color: 'green' },
  { key: 'status4xx', label: '4xx', color: 'amber' },
  { key: 'status5xx', label: '5xx', color: 'red' },
  { key: 'timeoutCount', label: '超时', color: 'violet' },
  { key: 'offlineCount', label: 'Gateway 离线', color: 'text-muted' },
];
const LATENCY_SERIES = [
  { key: 'latencyLt100ms', label: '<100ms', color: 'green' },
  { key: 'latencyLt1s', label: '<1s', color: 'primary' },
  { key: 'latencyLt5s', label: '<5s', color: 'amber' },
  { key: 'latencyGe5s', label: '≥5s', color: 'red' },
];
const TRAFFIC_SERIES = [
  { key: 'bytesFromApp', label: 'App → Gateway', color: 'amber' },
  { key: 'bytesToApp', label: 'Gateway → App', color: 'green', fill: true },
];
const CONNECTION_SERIES = [
  { key: 'peakOnlineGateways', label: 'Gateway', color: 'primary', fill: true },
  { key: 'peakAppWebSockets', label: 'App WebSocket', color: 'violet' },
];
const ACTIVE_SERIES = [
  { key: 'activeGateways', label: '活跃', color: 'primary', fill: true },
  { key: 'newGateways', label: '新增', color: 'violet' },
];

function renderOverview(summary, analytics) {
  const totals = analytics.points.reduce((sum, point) => {
    for (const key of Object.keys(sum)) sum[key] += Number(point[key]) || 0;
    return sum;
  }, {
    requestCount: 0, errorCount: 0, websocketCount: 0, bytesFromApp: 0, bytesToApp: 0,
    latencySumMs: 0, status2xx: 0, status3xx: 0, status4xx: 0, status5xx: 0,
    timeoutCount: 0, offlineCount: 0, latencyGe5s: 0, wsClosedCount: 0, wsDurationSumS: 0,
    gatewayConnects: 0,
  });
  const responded = totals.status2xx + totals.status3xx + totals.status4xx + totals.status5xx;
  const errorRate = totals.requestCount > 0 ? totals.errorCount / totals.requestCount : null;
  const s = analytics.summary;
  document.querySelector('#relay-stats').innerHTML = statCards([
    { label: '在线 Gateway', value: formatNumber(s.onlineGateways), detail: `已注册 ${formatNumber(s.registeredGateways)} · 停用 ${formatNumber(s.disabledGateways)}` },
    { label: '今日活跃', value: formatNumber(s.activeToday), detail: `7 日 ${formatNumber(s.active7d)} · 30 日 ${formatNumber(s.active30d)}` },
    { label: 'App 连接', value: formatNumber(s.appWebSockets), detail: `进行中请求 ${formatNumber(s.inFlightRequests)}` },
    { label: 'HTTP 请求', value: formatNumber(totals.requestCount), detail: `WS 新建 ${formatNumber(totals.websocketCount)}` },
    { label: '错误率', value: formatPercent(errorRate, 2), detail: `超时 ${formatNumber(totals.timeoutCount)} · 离线 ${formatNumber(totals.offlineCount)}`, tone: errorRate !== null && errorRate > 0.05 ? 'risk' : '' },
    { label: '平均耗时', value: responded > 0 ? `${Math.round(totals.latencySumMs / responded)} ms` : '—', detail: `≥5s 慢请求 ${formatNumber(totals.latencyGe5s)}` },
    { label: 'WS 平均时长', value: totals.wsClosedCount > 0 ? formatDuration(totals.wsDurationSumS / totals.wsClosedCount) : '—', detail: `已关闭 ${formatNumber(totals.wsClosedCount)}` },
    { label: '传输流量', value: formatBytes(totals.bytesFromApp + totals.bytesToApp), detail: `Gateway 重连 ${formatNumber(totals.gatewayConnects)}` },
  ]);

  const labelOf = (point) => (state.analyticsRange === '24h' ? formatTime(point.bucketStart) : formatDay(point.bucketStart));
  const count = (value) => formatNumber(Math.round(value));
  const charts = [
    ['requests', REQUEST_SERIES, count],
    ['status', STATUS_SERIES, count],
    ['latency', LATENCY_SERIES, count],
    ['traffic', TRAFFIC_SERIES, formatBytes],
    ['connections', CONNECTION_SERIES, count],
    ['active', ACTIVE_SERIES, count],
  ];
  for (const [id, series, format] of charts) {
    renderLegend(document.querySelector(`#legend-${id}`), series);
    drawLineChart(document.querySelector(`#chart-${id}`), analytics.points, series, { format, labelOf });
  }

  const limits = summary.limits;
  document.querySelector('#runtime').innerHTML = [
    ['运行时间', formatDuration(summary.uptimeSeconds)],
    ['注册容量', `${summary.registeredGateways} / ${limits.maxRegisteredGateways}`],
    ['在线上限', formatNumber(limits.maxOnlineGateways)],
    ['App 连接上限', formatNumber(limits.maxAppWebSockets)],
    ['单 Gateway 并发请求', formatNumber(limits.maxInFlightRequestsPerGateway)],
    ['请求超时', `${Math.round(limits.requestTimeoutMs / 1000)} 秒`],
    ['单请求上限', formatBytes(limits.maxRequestBodyBytes)],
    ['每来源注册频率', `${limits.enrollmentAttemptsPerHour} 次 / 小时`],
  ].map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('');
}

function renderGateways() {
  const keyword = gatewaySearch.value.trim().toLowerCase();
  const gateways = keyword
    ? state.gateways.filter((gateway) => [gateway.name, gateway.id, gateway.gatewayVersion, gateway.connection?.gatewayVersion]
      .some((value) => String(value ?? '').toLowerCase().includes(keyword)))
    : state.gateways;
  document.querySelector('#gateway-count').textContent = keyword
    ? `${gateways.length} / ${state.gateways.length}`
    : `${state.gateways.length}`;
  if (gateways.length === 0) {
    gatewayRows.innerHTML = `<tr><td colspan="8" class="empty-row">${keyword ? '没有匹配的 Gateway' : '还没有 Gateway'}</td></tr>`;
    return;
  }
  gatewayRows.innerHTML = gateways.map((gateway) => {
    const online = Boolean(gateway.connection);
    const version = gateway.connection?.gatewayVersion || gateway.gatewayVersion || '—';
    const lastActive = gateway.lastActiveAt || gateway.lastConnectedAt;
    const status = gateway.disabled
      ? '<span class="pill risk">已停用</span>'
      : online ? '<span class="pill ok">在线</span>' : '<span class="pill">离线</span>';
    return `<tr>
      <td><strong>${escapeHtml(gateway.name)}</strong><code class="sub">${escapeHtml(gateway.id)}</code></td>
      <td>${status}</td>
      <td>${escapeHtml(version)}</td>
      <td class="num">${lastActive ? escapeHtml(formatDateTime(lastActive)) : '—'}</td>
      <td class="num">${formatNumber(gateway.requestCount)} / ${formatNumber(gateway.websocketCount)}</td>
      <td class="num">${formatBytes(gateway.bytesFromApp + gateway.bytesToApp)}</td>
      <td class="num">${formatNumber(gateway.errorCount)}</td>
      <td class="actions">
        <button class="ghost-button compact" type="button" data-id="${escapeHtml(gateway.id)}" data-action="${gateway.disabled ? 'enable' : 'disable'}">${gateway.disabled ? '恢复' : '停用'}</button>
        ${online ? `<button class="danger-button compact" type="button" data-id="${escapeHtml(gateway.id)}" data-action="disconnect">断开</button>` : ''}
      </td>
    </tr>`;
  }).join('');
}

function showView(view) {
  state.view = view;
  sessionStorage.setItem(VIEW_KEY, view);
  document.querySelectorAll('[data-view]').forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-view-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== view;
  });
  load();
}

document.querySelectorAll('[data-view]').forEach((button) => {
  button.addEventListener('click', () => showView(button.dataset.view));
});

document.querySelectorAll('[data-range-group]').forEach((group) => {
  group.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-range]');
    if (!button) return;
    group.querySelectorAll('button').forEach((candidate) => {
      const active = candidate === button;
      candidate.classList.toggle('active', active);
      candidate.setAttribute('aria-pressed', String(active));
    });
    if (group.dataset.rangeGroup === 'analytics') state.analyticsRange = button.dataset.range;
    else state.usageRange = button.dataset.range;
    load();
  });
});

gatewaySearch.addEventListener('input', renderGateways);
refreshButton.addEventListener('click', load);
document.querySelector('#logout').addEventListener('click', redirectToLogin);
document.querySelector('#theme-toggle').addEventListener('click', () => {
  window.relayTheme?.cycle();
  // 图表颜色来自 CSS 变量，主题变化后用缓存数据重绘，不额外请求。
  if (state.view === 'users' && state.usage) renderUsage(state.usage);
  if (state.view === 'overview') load();
});

gatewayRows.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  if (button.dataset.action === 'disable'
    && !window.confirm('停用后该 Gateway 的远程访问会立即断开，确定继续？')) {
    return;
  }
  button.disabled = true;
  try {
    await api(`/gateways/${button.dataset.id}/${button.dataset.action}`, { method: 'POST' });
    await load();
  } catch (error) {
    if (error?.code !== 'admin_unauthorized') {
      button.disabled = false;
      message.textContent = '操作失败，请稍后重试';
    }
  }
});

setInterval(() => {
  if (!document.hidden) load();
}, 30_000);

if (adminToken) {
  showView(state.view);
} else {
  redirectToLogin();
}
