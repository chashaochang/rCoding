import assert from 'node:assert/strict';
import test from 'node:test';
import { checkConsoleTypography, readConsoleTypographyFiles } from '../scripts/check-console-typography.mjs';

test('全部自有 Console 样式及业务模板受字体角色约束', () => {
  assert.deepEqual(checkConsoleTypography(readConsoleTypographyFiles()), []);
});

test('约束会阻止裸值、倍率、视口字号、简写和局部 token 覆盖', () => {
  for (const rule of ['font-size:17px', 'font-size:2em', 'font-size:clamp(12px,4vw,38px)',
    'font:700 19px/1.2 sans-serif', '--font-size-meta:10px', 'font-size:var(--font-size-surprise)']) {
    assert.ok(checkConsoleTypography({'new.css': `.row{${rule};}`} ).length, rule);
  }
  assert.ok(checkConsoleTypography({'console-typography.css': ':root{--font-size-reading:18px;}'}).length);
  assert.ok(checkConsoleTypography({'new.css': '.list-title{font-size:var(--font-size-stat);}'}).length);
});

test('约束覆盖内联样式、JS 赋值与图标例外的扩大', () => {
  for (const code of ['node.style.fontSize = "17px"', '({fontSize:"22px"})',
    '<p style="font-size:19px">', 'node.style.setProperty("font-size", "22px")']) {
    assert.ok(checkConsoleTypography({'new.js': code}).length, code);
  }
  assert.deepEqual(checkConsoleTypography({'console-provider-icon.js': 'fontSize: Math.round(size * 0.46) + "px",'}), []);
  assert.ok(checkConsoleTypography({'console-provider-icon.js': 'fontSize: Math.round(size * 0.8) + "px",'}).length);
});
