import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const asset = (name: string) => readFileSync(new URL('./console-assets/' + name, import.meta.url), 'utf8');
test('系统页与自动化通知分区保留唯一业务入口与条件绑定面板', () => {
  const html = asset('index.html');
  const systemSection = html.split('id="view-system"')[1].split('id="view-providers"')[0];
  const automationSection = html.split('id="view-automation"')[1].split('id="view-health"')[0];
  for (const id of ['relayAccessToggleSwitch', 'gatewayConnectionQr', 'approvalPendingList', 'approvalRulesList', 'diagnosticList']) {
    assert.equal(systemSection.split(`id="${id}"`).length - 1, 1, id);
  }
  for (const id of ['gatewayChannelSummary', 'gatewayFeishuManageButton', 'gatewayIlinkBindButton', 'gatewayChannelList']) {
    assert.equal(automationSection.split(`id="${id}"`).length - 1, 1, id);
  }
  assert.match(automationSection, /<header[^>]*>[\s\S]*id="gatewayNotificationSectionTitle"[\s\S]*id="gatewayChannelSummary"[\s\S]*id="gatewayFeishuManageButton"[\s\S]*?<\/header>/);
  assert.match(automationSection, /id="gatewayIlinkBindingPanel" class="notification-ilink-binding hidden"/);
  assert.doesNotMatch(systemSection, /class="eyebrow"|<h2 data-i18n="通知渠道"/);
  const security = systemSection.match(/<section id="gatewaySecuritySection"[^>]*>/)?.[0] || '';
  assert.ok(security);
  assert.match(security, /data-tool-panel="security"[^>]*hidden/);
  for (const [tab, panel] of [['Connection', 'Connection'], ['Diagnostics', 'Diagnostics'], ['Security', 'Security']]) {
    assert.match(systemSection, new RegExp(`id="system${tab}Tab"[^>]*aria-controls="gateway${panel}Section"`));
    assert.match(systemSection, new RegExp(`id="gateway${panel}Section"[^>]*aria-labelledby="system${tab}Tab"`));
  }
  assert.ok(systemSection.indexOf('id="gatewaySecuritySection"') > systemSection.indexOf('id="gatewayDiagnosticsSection"'));
  const diagnostics = systemSection.split('id="gatewayDiagnosticsSection"')[1].split('<section id="gatewaySecuritySection"')[0];
  assert.doesNotMatch(diagnostics, /<details\b|<summary\b/);
  assert.equal((diagnostics.match(/class="system-monitor-group"/g) || []).length, 2);
});
test('系统布局限定作用域，保留扫码尺寸与触摸命中区', () => {
  const css = asset('console-system-layout.css');
  assert.match(asset('index.html'), /console-system-layout\.css\?v=console-system-layout-20261029/);
  assert.match(css, /minmax\(280px, 0\.8fr\) minmax\(0, 2fr\)/);
  assert.match(css, /minmax\(294px, 342px\) minmax\(0, 1fr\)/);
  assert.match(css, /@media \(any-pointer: coarse\)/);
  assert.match(css, /min-height: 44px/);
  assert.doesNotMatch(css, /!important|overflow-y:\s*(?:auto|scroll)|max-height:/);
});
