import assert from 'node:assert/strict';
import test from 'node:test';
import { formatUsageTrendTokens, usageTrendLabelIndices, usageTrendScale, usageTrendTokens } from './console-assets/console-usage-trend.js';

test('柱顶与纵轴统一M单位且小用量不丢失精度', () => {
  for (const [value, text] of [[0, '0M'], [1, '0.000001M'], [1200, '0.0012M'], [14000, '0.014M'], [1_234_567, '1.23M'], [20_000_000, '20M']]) {
    assert.equal(formatUsageTrendTokens(value), text);
  }
});

test('用量保留raw优先级和零值，拒绝无穷及无效数据', () => {
  assert.equal(usageTrendTokens({rawTokens: 0, tokens: 100}), 0);
  assert.equal(usageTrendTokens({rawTokens: 123, effectiveTokens: 50}), 123);
  assert.equal(usageTrendTokens({tokens: 50}), 50);
  assert.equal(usageTrendTokens({effectiveTokens: 12}), 12);
  for (const rawTokens of [-1, Infinity, 'NaN', undefined]) {
    assert.equal(usageTrendTokens({rawTokens}), 0);
  }
});

test('柱状图零基线使用整洁刻度，不夸大小值或裁切峰值', () => {
  for (const [maximum, scale] of [[0, 1], [1, 1], [123, 200], [5600, 10000], [2e6, 2e6]]) {
    assert.equal(usageTrendScale(maximum), scale);
    assert.ok(scale >= maximum);
  }
});

test('用量横轴按宽度选刻度且保留首尾，不减少数据柱子', () => {
  assert.deepEqual(usageTrendLabelIndices(0, 320), []);
  assert.deepEqual(usageTrendLabelIndices(24, 0), []);
  assert.deepEqual(usageTrendLabelIndices(1, 320), [0]);
  assert.deepEqual(usageTrendLabelIndices(30, 100), [0]);
  assert.ok(usageTrendLabelIndices(24, 1000).length > usageTrendLabelIndices(24, 240).length);
  for (let count = 2; count <= 30; count++) {
    for (const width of [120, 180, 240, 280, 320, 390, 592, 820, 1440]) {
      const indices = usageTrendLabelIndices(count, width);
      assert.equal(indices[0], 0);
      assert.equal(indices.at(-1), count - 1);
      assert.equal(new Set(indices).size, indices.length);
      const barWidth = (width - (count - 1) * 4) / count;
      let previousEnd = -8;
      for (const index of indices) {
        const start = index === 0 ? 0 : index === count - 1 ? width - 56
          : barWidth / 2 + index * (barWidth + 4) - 28;
        assert.ok(start >= previousEnd + 8 - 0.01, `${count}点/${width}px: 时间刻度重叠`);
        assert.ok(start + 56 <= width);
        previousEnd = start + 56;
      }
    }
  }
});
