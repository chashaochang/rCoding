function normalizedDiffPath(value) {
  return String(value || "")
    .trim()
    .replace(/^"|"$/g, "")
    .replaceAll("\\\\", "\\")
    .replaceAll("\\\"", "\"")
    .replaceAll("\\", "/")
    .replace(/^\/?(?:a|b)\//, "")
    .replace(/^\/+|\/+$/g, "");
}

function appendUniquePath(paths, seen, candidate) {
  const path = normalizedDiffPath(candidate);
  if (!path || path === "dev/null" || seen.has(path)) return;
  seen.add(path);
  paths.push(path);
}

export function unifiedDiffFilePaths(diffValue) {
  const paths = [];
  const seen = new Set();
  let currentChunkHasHeader = false;
  for (const line of String(diffValue || "").split(/\r?\n/)) {
    const header = line.match(/^diff --git "?a\/(.+?)"? "?b\/(.+?)"?\s*$/);
    if (line.startsWith("diff --git ")) {
      currentChunkHasHeader = Boolean(header);
    }
    if (header) {
      appendUniquePath(paths, seen, header[2]);
      continue;
    }
    if (currentChunkHasHeader) continue;
    const added = line.match(/^\+\+\+\s+"?b\/(.+?)"?\s*$/);
    if (added) {
      appendUniquePath(paths, seen, added[1]);
      continue;
    }
    const deleted = line.match(/^---\s+"?a\/(.+?)"?\s*$/);
    if (deleted) {
      appendUniquePath(paths, seen, deleted[1]);
    }
  }
  return paths;
}

function fileName(pathValue) {
  const path = normalizedDiffPath(pathValue);
  const segments = path.split("/").filter(Boolean);
  return segments.pop() || path;
}

export function summarizeChangedFilePaths(pathValues, fallback = "文件变更") {
  const paths = [];
  const seen = new Set();
  for (const pathValue of Array.isArray(pathValues) ? pathValues : []) {
    const path = normalizedDiffPath(pathValue);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    paths.push(path);
  }
  if (paths.length === 0) return fallback;
  const visible = paths.slice(0, 3).map(fileName);
  const suffix = paths.length > visible.length ? ` 等 ${paths.length} 个文件` : "";
  return `${visible.join("、")}${suffix}`;
}

function diffDetailBody(view) {
  if (!String(view?.id || "").startsWith("diff-")) return "";
  const details = Array.isArray(view?.details) ? view.details : [];
  const detail = details.find((item) => item?.title === "Diff 详情");
  return String(detail?.body || "");
}

export function applyFileChangeSummaries(views) {
  return (Array.isArray(views) ? views : []).map((view) => {
    if (view?.kind === "stage") {
      const events = applyFileChangeSummaries(view.events);
      return events === view.events ? view : { ...view, events };
    }
    const diff = diffDetailBody(view);
    if (!String(view?.id || "").startsWith("diff-")) return view;
    return {
      ...view,
      text: summarizeChangedFilePaths(unifiedDiffFilePaths(diff)),
    };
  });
}
