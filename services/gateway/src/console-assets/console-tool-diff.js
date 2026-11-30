import { splitUnifiedDiffContent } from "./console-diff-parser.js";

// 默认折叠时只保留文本；展开后再构建有界行，避免长会话挂载大量编辑器。
export function renderToolDiff(parent, content, document = globalThis.document) {
  const parsed = splitUnifiedDiffContent(String(content || "").slice(0, 32768).split("\n").slice(0, 400).join("\n"));
  const left = parsed.leftText.split("\n"), right = parsed.rightText.split("\n");
  const table = document.createElement("table");
  table.className = "pi-tool-diff";
  const append = (oldNumber, newNumber, text, kind, marker) => {
    const row = document.createElement("tr"); row.className = kind;
    for (const value of [oldNumber ?? "", newNumber ?? "", marker, text]) {
      const cell = document.createElement("td"); cell.textContent = String(value); row.append(cell);
    }
    table.append(row);
  };
  left.forEach((text, i) => {
    const removed = parsed.leftLineClasses[i] === "removed";
    const added = parsed.rightLineClasses[i] === "added";
    if (removed) append(parsed.leftLineNumbers[i], null, text, "removed", "−");
    if (added) append(null, parsed.rightLineNumbers[i], right[i], "added", "+");
    if (!removed && !added) append(parsed.leftLineNumbers[i], parsed.rightLineNumbers[i], text, parsed.leftLineClasses[i], " ");
  });
  parent.replaceChildren(table);
}
