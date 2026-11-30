import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// 角色和例外集中登记；新增值必须先明确用途，不能靠局部覆盖规避检查。
export const typographyRoles = Object.freeze({
  meta: [12, 18], content: [13, 20], control: [13, 20], name: [13, 20],
  section: [14, 20], dialog: [16, 24], reading: [15, 24],
  'reading-h1': [20, 28], 'reading-h2': [18, 26], 'reading-h3': [16, 24], 'reading-h4': [15, 24],
  code: [13, 20], 'code-meta': [12, 18], chart: [12, 16], stat: [22, 26],
  brand: [15, 22], login: [18, 26], 'icon-locale': [10], 'icon-meta': [12],
  'icon-glyph': [20], 'icon-close': [24],
});

const exceptionalRoles = {
  stat: /(?:^|\s)\.usage-metric-card strong$|^\.limit-heading strong$/,
  chart: /^\.(?:trend-label|trend-y-axis|trend-value|heatmap-hour-label|usage-calendar-months|usage-calendar-weekdays)$/,
  brand: /^\.topbar h1$/, login: /^\.login-card h2$/,
  'icon-locale': /^\.locale-toggle-label$/,
  'icon-meta': /^\.(?:provider-add-option-mark|session-file-icon)$/,
  'icon-glyph': /^\.(?:session-git-branch-icon|session-workspace-picker-arrow|session-agent-row::after|session-pending-remove|session-quick-add-button|session-permission-check|extension-visual-fallback)$|^\.gateway-page /,
  'icon-close': /^\.session-generated-image-preview-close$/,
};

export function checkConsoleTypography(files) {
  const errors = [];
  for (const [name, original] of Object.entries(files)) {
    const text = original.replace(/\/\*[\s\S]*?\*\//g, '');
    if (name.endsWith('.css')) {
      for (const block of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = block[1].trim().replace(/\s+/g, ' ');
        const role = block[2].match(/(?<![\w-])font-size:\s*var\(--font-size-([\w-]+)\)/)?.[1];
        if (role && exceptionalRoles[role] && !exceptionalRoles[role].test(selector)) {
          errors.push(`${name}: ${selector} 不属于 ${role} 的登记场景`);
        }
      }
      for (const match of text.matchAll(/(^|[;{])\s*(font-size|font|--font-size-[\w-]+|--line-height-[\w-]+)\s*:\s*([^;}]+)/gm)) {
        const [, , property, raw] = match;
        const value = raw.trim();
        if (property.startsWith('--')) {
          const isSize = property.startsWith('--font-size-');
          const role = property.replace(/^--(?:font-size|line-height)-/, '');
          const expected = typographyRoles[role]?.[isSize ? 0 : 1];
          if (name !== 'console-typography.css' || value !== `${expected}px`) errors.push(`${name}: ${property}: ${value} 未登记或覆盖了字体角色`);
        } else if (property === 'font-size' && value !== 'inherit' && !/^var\(--font-size-[\w-]+\)$/.test(value)) {
          errors.push(`${name}: 禁止裸字号 ${value}`);
        } else if (property === 'font' && value !== 'inherit' && !/^var\(--font-size-[\w-]+\)\/var\(--line-height-[\w-]+\) var\(--font-mono\)$/.test(value)) {
          errors.push(`${name}: font 简写未使用角色 ${value}`);
        }
        for (const ref of value.matchAll(/var\(--font-size-([\w-]+)\)/g)) {
          if (!typographyRoles[ref[1]]) errors.push(`${name}: 未登记的字体角色 ${ref[1]}`);
        }
      }
    } else if (/\.(js|html)$/.test(name)) {
      // Provider 字母图标随容器缩放是唯一动态例外；必须保留确切值域公式。
      let withoutIcon = name === 'console-provider-icon.js'
        ? text.replace('fontSize: Math.round(size * 0.46) + "px",', '') : text;
      withoutIcon = withoutIcon.replace(/\bfontSize:\s*['"]var\(--font-size-([\w-]+)\)['"]/g,
        (match, role) => typographyRoles[role] && !exceptionalRoles[role] ? '' : match);
      if (/\bfontSize\s*[:=]|\bfont-size\s*:|\.style\.font\s*=|\bfont\s*:\s*['"]?[^;]*\d+(?:px|em|rem|vw)|setProperty\(\s*['"](?:font|font-size)/.test(withoutIcon)) {
        errors.push(`${name}: 不允许业务模板动态指定字号`);
      }
    }
  }
  return errors;
}

export function readConsoleTypographyFiles() {
  const root = fileURLToPath(new URL('../src/console-assets/', import.meta.url));
  return Object.fromEntries([...readdirSync(root).filter(name => /\.(css|js|html)$/.test(name))
    .map(name => [name, readFileSync(resolve(root, name), 'utf8')]),
    ['console-code-reader-entry.js', readFileSync(new URL('./console-code-reader-entry.js', import.meta.url), 'utf8')]]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkConsoleTypography(readConsoleTypographyFiles());
  if (errors.length) { process.stderr.write(errors.join('\n') + '\n'); process.exitCode = 1; }
  else process.stdout.write('Console 字体角色与例外检查通过\n');
}
