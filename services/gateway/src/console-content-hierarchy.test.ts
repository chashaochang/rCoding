import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyCronTime, plainTextSummary } from './console-assets/console-content-presentation.js';
import { extensionAvailabilityTone } from './console-assets/console-extension-center.js';

test('结果摘要移除格式但保留内容，完整结果不被改写', () => {
  const raw = '# 结果\n\n**完成** [报告](./报告.md)\n- `校验通过`\n\n![截图](./a.png)';
  assert.equal(plainTextSummary(raw), '结果 完成 报告 校验通过 截图');
  assert.equal(raw, '# 结果\n\n**完成** [报告](./报告.md)\n- `校验通过`\n\n![截图](./a.png)');
  assert.equal(plainTextSummary('<script>evil()</script>正文'), 'evil()正文');
});

test('摘要有界且不会截断 emoji 的代理对', () => {
  assert.equal(plainTextSummary('😀任务结果', 2), '😀任…');
  assert.equal(Array.from(plainTextSummary('长'.repeat(20000), 100000)).length, 501);
  assert.equal(plainTextSummary(null), '');
});

test('仅对明确的每日 Cron 给出时间摘要，不猜测复杂计划', () => {
  assert.equal(dailyCronTime('0 9 * * *'), '09:00');
  assert.equal(dailyCronTime('59 23 * * *'), '23:59');
  for (const cron of ['0 24 * * *', '60 9 * * *', '0 9 * * 1-5', '*/5 * * * *', 'bad']) assert.equal(dailyCronTime(cron), '');
});

test('扩展失败、待授权与普通只读状态有不同的视觉职责', () => {
  assert.equal(extensionAvailabilityTone('failed'), 'risk');
  assert.equal(extensionAvailabilityTone('needs-auth'), 'attention');
  assert.equal(extensionAvailabilityTone('unavailable'), 'attention');
  for (const status of ['connected', 'available', 'disabled', 'isolated', 'readonly', 'pending']) {
    assert.equal(extensionAvailabilityTone(status), 'muted');
  }
});
