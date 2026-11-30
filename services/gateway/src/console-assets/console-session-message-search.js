export function messageSearchResultKeys(views, options = {}) {
  const query = String(options.query || "").trim().toLowerCase();
  if (!query) {
    return [];
  }
  const keyForView = typeof options.keyForView === "function"
    ? options.keyForView
    : (view, index) => view?.id || index;
  const searchTextForView = typeof options.searchTextForView === "function"
    ? options.searchTextForView
    : (view) => view?.text || "";

  return (views || [])
    .map((view, index) => ({
      key: String(keyForView(view, index) || ""),
      text: String(searchTextForView(view) || "").toLowerCase(),
    }))
    .filter((item) => item.key && item.text.includes(query))
    .map((item) => item.key);
}

export function resolveMessageSearchSelection(resultKeys, currentKey) {
  const keys = Array.isArray(resultKeys) ? resultKeys : [];
  if (keys.length === 0) {
    return { currentKey: "", currentIndex: -1 };
  }
  const currentIndex = keys.indexOf(String(currentKey || ""));
  if (currentIndex >= 0) {
    return { currentKey: keys[currentIndex], currentIndex };
  }
  return { currentKey: keys[0], currentIndex: 0 };
}

export function stepMessageSearchSelection(resultCount, currentIndex, direction) {
  const count = Number.isFinite(resultCount) ? Math.max(0, Math.floor(resultCount)) : 0;
  if (count === 0) {
    return -1;
  }
  const index = Number.isFinite(currentIndex) ? Math.floor(currentIndex) : -1;
  if (index < 0 || index >= count) {
    return direction < 0 ? count - 1 : 0;
  }
  return (index + (direction < 0 ? -1 : 1) + count) % count;
}
