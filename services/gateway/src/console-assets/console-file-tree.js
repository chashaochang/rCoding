export const MAX_SESSION_FILE_SEARCH_RESULTS = 50;

export function createSessionFileTreeState() {
  return {
    directories: Object.create(null),
    expandedPaths: new Set([""]),
    loadingPaths: new Set(),
  };
}

export function storeSessionDirectoryListing(tree, listing) {
  const normalized = {
    path: String(listing?.path || ""),
    parentPath: listing?.parentPath === null ? null : String(listing?.parentPath || ""),
    entries: Array.isArray(listing?.entries) ? listing.entries.slice() : [],
    totalCount: Number(listing?.totalCount || 0),
    truncated: Boolean(listing?.truncated),
  };
  tree.directories[normalized.path] = normalized;
  tree.loadingPaths.delete(normalized.path);
  return normalized;
}

export function toggleSessionFileDirectory(tree, relativePath) {
  const path = String(relativePath || "");
  if (tree.expandedPaths.has(path)) {
    if (path) {
      tree.expandedPaths.delete(path);
    }
    return { expanded: path === "", shouldLoad: false };
  }
  tree.expandedPaths.add(path);
  return { expanded: true, shouldLoad: !tree.directories[path] };
}

export function sessionFileDirectoryAncestors(filePath) {
  const parts = String(filePath || "").split("/").filter(Boolean);
  const directories = [""];
  let current = "";
  for (const part of parts.slice(0, -1)) {
    current = current ? `${current}/${part}` : part;
    directories.push(current);
  }
  return directories;
}

export function sessionFileTreeRows(tree) {
  const rows = [];
  const visited = new Set();
  function visit(relativePath, depth) {
    if (visited.has(relativePath)) {
      return;
    }
    visited.add(relativePath);
    const listing = tree.directories[relativePath];
    if (!listing) {
      return;
    }
    for (const entry of listing.entries) {
      const row = { ...entry, depth };
      rows.push(row);
      if (entry.type === "directory" && tree.expandedPaths.has(entry.path)) {
        visit(entry.path, depth + 1);
      }
    }
    if (listing.truncated) {
      rows.push({
        type: "notice",
        path: `${relativePath}/.truncated`,
        name: "仅显示前 500 项",
        depth,
      });
    }
  }
  visit("", 0);
  return rows;
}

export function limitSessionFileSearchResults(results) {
  return (Array.isArray(results) ? results : []).slice(0, MAX_SESSION_FILE_SEARCH_RESULTS);
}
