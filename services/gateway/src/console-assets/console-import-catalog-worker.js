export const IMPORT_PAGE_SIZE = 24;
const allowed = new Set(["codex", "claude-code"]);

// 旧接口为两个客户端同时提供 groups 和 threads；只读取一种，避免每条记录重复进入索引。
export function createImportCatalog(payload) {
  const excluded = new Set((payload.sources || []).filter(s => !s.enabled || !s.supported
    || s.status === "unsupported" || s.status === "disabled").map(s => s.provider));
  let entries = [];
  const seen = new Set();
  function add(raw, path) {
    const provider = raw?.provider || "codex";
    const key = `${provider}:${raw?.id}`;
    if (!raw?.id || !allowed.has(provider) || excluded.has(provider) || seen.has(key)) return;
    seen.add(key);
    const thread = { id: raw.id, provider, title: String(raw.title || "").slice(0, 512),
      preview: String(raw.preview || "").slice(0, 2048), workspacePath: raw.workspacePath || path || "",
      createdAt: raw.createdAt, updatedAt: raw.updatedAt, hasReplayableHistory: Boolean(raw.hasReplayableHistory) };
    const search = [thread.id, thread.title, thread.preview, thread.workspacePath, provider, provider.replace("-", " ")].join("\n").toLowerCase();
    entries.push({ key, thread, search });
  }
  if (Array.isArray(payload.groups)) {
    for (const group of payload.groups) for (const raw of group.threads || []) add(raw, group.workspacePath);
  } else {
    for (const raw of payload.threads || []) add(raw, "");
  }
  entries.sort((a, b) => String(b.thread.updatedAt || b.thread.createdAt || "").localeCompare(String(a.thread.updatedAt || a.thread.createdAt || "")));
  let last = null, matches = [];
  return {
    page(query = "", index = 0) {
      const term = query.trim().toLowerCase();
      if (term !== last) { matches = term ? entries.filter(e => e.search.includes(term)) : entries; last = term; }
      const pages = Math.ceil(matches.length / IMPORT_PAGE_SIZE);
      const page = Math.max(0, Math.min(pages - 1, Math.trunc(index) || 0));
      return { page, pages, total: matches.length,
        threads: matches.slice(page * IMPORT_PAGE_SIZE, (page + 1) * IMPORT_PAGE_SIZE).map(e => e.thread) };
    },
    remove(keys) {
      const removed = new Set(keys);
      entries = entries.filter(e => !removed.has(e.key));
      last = null; matches = [];
    },
  };
}

if (typeof self !== "undefined" && typeof document === "undefined") {
  let catalog;
  self.onmessage = async ({ data }) => {
    try {
      if (data.type === "load") {
        catalog = createImportCatalog(await new Response(data.blob).json());
        self.postMessage({ type: "ready" });
      } else if (data.type === "remove") {
        catalog.remove(data.keys);
      } else if (data.type === "page") {
        self.postMessage({ type: "page", revision: data.revision, ...catalog.page(data.query, data.page) });
      }
    } catch {
      self.postMessage({ type: "error" });
    }
  };
}
