import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

// 浏览器按完整 URL（含 ?v=）区分 ES 模块实例；同一文件被不同版本键引用会重复下载、执行，
// 模块级状态也会出现两份。这里约束每个 Console 模块在全部入口里只用一种引用写法。
test("Console 同一模块在所有入口使用相同的缓存键", () => {
  const assetDirectory = new URL("./console-assets/", import.meta.url);
  const specifiers = new Map<string, Map<string, string[]>>();
  for (const fileName of readdirSync(assetDirectory)) {
    if (!fileName.endsWith(".js")) continue;
    const source = readFileSync(new URL(fileName, assetDirectory), "utf8");
    for (const match of source.matchAll(/["']\.\/([a-z0-9-]+\.m?js)(\?v=[^"']*)?["']/g)) {
      const byVersion = specifiers.get(match[1]!) ?? new Map<string, string[]>();
      const version = match[2] ?? "";
      byVersion.set(version, [...(byVersion.get(version) ?? []), fileName]);
      specifiers.set(match[1]!, byVersion);
    }
  }
  const conflicts = [...specifiers]
    .filter(([, byVersion]) => byVersion.size > 1)
    .map(([moduleName, byVersion]) => `${moduleName}: ${[...byVersion]
      .map(([version, files]) => `${version || "(无版本)"} <- ${files.join(",")}`)
      .join(" | ")}`);
  assert.deepEqual(conflicts, []);
});

for (const { title, modules, marker } of [
  { title: "Console 额度初始化", modules: ["console.js"], marker: "quota-init-20261205" },
  { title: "Git 分支与差异导航", modules: ["console-workspace-git-data.js", "console-workspace-git.js", "console-workspace-git-view.js", "console-workspace-git-explorer.js", "console-workspace-git-diff-view.js", "console.js"], marker: "git-navigation-20261105" },
  { title: "Agent 最近优先排序", modules: ["console-agent-relationships.js"], marker: "agent-recent-first-20261102" },
  { title: "Claude 详情", modules: ["console-claude-tool-detail.js", "console-utils.js"], marker: "claude-details-20261028" },
  { title: "Agent 工具指标", modules: ["console-agent-relationships.js", "console-utils.js", "console-i18n.js"], marker: "agent-metrics-20261102" },
  { title: "Agent 发起位置", modules: ["console-utils.js", "console-agent-timeline.js", "console-claude-tool-detail.js", "console-session-stages.js", "console-agent-relationships.js", "console.js"], marker: "agent-launch-20261102" },
  { title: "Agent 历史兼容", modules: ["console-utils.js", "console-session-stages.js", "console-agent-relationships.js", "console.js"], marker: "agent-history-20261102" },
]) test(`${title}缓存键覆盖模块祖先及 HTML 入口且长度有界`, () => {
  const assetDirectory = new URL("./console-assets/", import.meta.url);
  const sources = readdirSync(assetDirectory)
    .filter((fileName) => /\.(?:js|html)$/.test(fileName))
    .map((fileName) => ({ fileName, source: readFileSync(new URL(fileName, assetDirectory), "utf8") }));
  const references = /["']((?:\.\/|console\/)([a-z0-9-]+\.js)(?:\?v=[^"']*)?)["']/g;
  const affected = new Set(modules);
  // 按现有反向依赖闭包刷新祖先；只更新叶子会被旧入口缓存继续引用。
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const { fileName, source } of sources) {
      if (!fileName.endsWith(".js") || affected.has(fileName)) continue;
      if ([...source.matchAll(references)].some((match) => affected.has(match[2]!))) {
        affected.add(fileName);
        expanded = true;
      }
    }
  }
  const referenced = new Set<string>();
  for (const { fileName, source } of sources) {
    for (const match of source.matchAll(references)) {
      assert.ok(match[1]!.length <= 2048, `${fileName} 的模块引用不得超过 2048 字符`);
      if (!affected.has(match[2]!)) continue;
      // 后续功能可以继续追加缓存键，但不能丢失已修改模块及祖先的刷新标记。
      assert.ok(match[1]!.includes(marker), `${fileName} 未刷新 ${match[2]}`);
      referenced.add(match[2]!);
    }
  }
  assert.deepEqual([...referenced].sort(), [...affected].sort());
});
