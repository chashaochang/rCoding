// 列表仅更新文件行；独立阅读抽屉始终复用同一节点，不受列表重绘与滚动影响。
export function createFileDrawerTree({ tree, renderEntry, emptyState }) {
  let signature = "";
  tree.addEventListener("keydown", event => {
    if (!event.target.matches?.(".session-file-row")) return;
    const rows = [...tree.querySelectorAll(".session-file-row")];
    const index = rows.indexOf(event.target);
    const direction = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (direction || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      rows[event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1
        : Math.max(0, Math.min(rows.length - 1, index + direction))]?.focus();
    } else if ((event.key === "ArrowRight" && event.target.getAttribute("aria-expanded") === "false")
      || (event.key === "ArrowLeft" && event.target.getAttribute("aria-expanded") === "true")) {
      event.preventDefault();
      event.target.click();
    }
  });
  return {
    render(rows, selectedPath, context = {}) {
      const next = JSON.stringify([rows, selectedPath, context]);
      if (next === signature) return;
      signature = next;
      const active = tree.ownerDocument.activeElement;
      const focusedPath = active?.dataset?.filePath;
      const scrollTop = tree.scrollTop;
      tree.replaceChildren();
      if (!rows.length) tree.append(emptyState(context.emptyMessage || ""));
      for (const entry of rows) {
        const row = renderEntry(entry, context);
        tree.append(row);
      }
      // 后台消息刷新不得把焦点移出用户正在操作的文件行。
      if (focusedPath !== undefined) {
        [...tree.querySelectorAll("[data-file-path]")]
          .find(row => row.dataset.filePath === focusedPath)?.focus({ preventScroll: true });
      }
      tree.scrollTop = scrollTop;
    },
  };
}

const BINARY_EXTENSIONS = new Set([
  "pdf", "zip", "gz", "tar", "7z", "rar", "apk", "ipa", "exe", "dll", "so", "bin",
  "mp3", "mp4", "mov", "mkv", "wav", "woff", "woff2", "ttf", "otf", "ico", "heic",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "sqlite", "db", "psd",
]);

export function isDownloadOnlyFile(entry) {
  const extension = String(entry.path || entry.name || "").split(".").at(-1).toLowerCase();
  return BINARY_EXTENSIONS.has(extension) || Number(entry.size || 0) > 10 * 1_048_576;
}
