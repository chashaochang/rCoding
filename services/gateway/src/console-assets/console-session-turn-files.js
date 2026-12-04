export const DEFAULT_TURN_FILE_VISIBLE_LIMIT = 12;

const STATUS_BADGES = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  unknown: "•",
};

const STATUS_LABELS = {
  added: "新增",
  modified: "修改",
  deleted: "删除",
  renamed: "重命名",
  unknown: "改动",
};

function normalizedStatus(value) {
  return Object.hasOwn(STATUS_BADGES, value) ? value : "unknown";
}

export function splitTurnFilePath(filePath) {
  const normalized = String(filePath || "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  const segments = normalized.split("/").filter(Boolean);
  return {
    name: segments.pop() || normalized || "--",
    directory: segments.join("/"),
  };
}

export function turnFileListView(summary, expanded = false) {
  const files = Array.isArray(summary?.files) ? summary.files : [];
  const totalCount = Math.max(files.length, Number(summary?.totalCount) || 0);
  const visibleCount = expanded
    ? files.length
    : Math.min(DEFAULT_TURN_FILE_VISIBLE_LIMIT, files.length);
  const visibleFiles = files.slice(0, visibleCount).map((file) => {
    const status = normalizedStatus(file?.status);
    return {
      ...file,
      ...splitTurnFilePath(file?.path),
      status,
      badge: STATUS_BADGES[status],
      statusLabel: STATUS_LABELS[status],
      insertions: Math.max(0, Number(file?.insertions) || 0),
      deletions: Math.max(0, Number(file?.deletions) || 0),
      showCounts: status !== "unknown",
    };
  });
  return {
    totalCount,
    visibleFiles,
    hiddenCount: Math.max(0, files.length - visibleFiles.length),
    unavailableCount: Math.max(0, totalCount - files.length),
    canToggle: files.length > DEFAULT_TURN_FILE_VISIBLE_LIMIT,
    expanded: Boolean(expanded),
  };
}

export function turnFileListRenderSignature(summary, expanded = false) {
  const view = turnFileListView(summary, expanded);
  return JSON.stringify([
    view.totalCount,
    view.hiddenCount,
    view.unavailableCount,
    view.expanded,
    view.visibleFiles.map((file) => [
      String(file?.path || ""),
      file.status,
      file.insertions,
      file.deletions,
    ]),
  ]);
}

function element(document, tagName, className = "", text = "") {
  const node = document.createElement(tagName);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function renderSessionTurnFiles({
  document,
  summary,
  expanded = false,
  t = (value) => value,
  tf = (value, values) => value.replace("{count}", String(values?.count ?? "")),
  onToggle = () => {},
  onOpenFile = () => {},
  onReviewAll = () => {},
} = {}) {
  const view = turnFileListView(summary, expanded);
  if (!document || view.totalCount <= 0) return null;

  const section = element(document, "section", "session-turn-files");
  section.rcodingTurnFileRenderSignature = turnFileListRenderSignature(summary, expanded);
  const heading = element(document, "div", "session-turn-files-heading");
  const mark = element(document, "span", "session-turn-files-mark");
  mark.setAttribute("aria-hidden", "true");
  mark.append(
    element(document, "i"),
    element(document, "i"),
    element(document, "i"),
  );
  heading.append(
    mark,
    element(
      document,
      "strong",
      "session-turn-files-title",
      tf("本轮改动 · {count}", { count: view.totalCount }),
    ),
  );

  const list = element(document, "div", "session-turn-files-list");
  list.setAttribute("role", "list");
  for (const file of view.visibleFiles) {
    const row = element(document, "button", `session-turn-file-row is-${file.status}`);
    row.type = "button";
    row.title = file.path || file.name;
    row.setAttribute("role", "listitem");
    row.setAttribute("aria-label", `${file.statusLabel} ${file.path || file.name}`);

    const badge = element(document, "span", "session-turn-file-status", file.badge);
    badge.title = t(file.statusLabel);
    const path = element(document, "span", "session-turn-file-path");
    path.append(element(document, "strong", "", file.name));
    if (file.directory) {
      path.append(element(document, "span", "", file.directory));
    }
    row.append(badge, path);
    if (file.showCounts) {
      const counts = element(document, "span", "session-turn-file-counts");
      counts.append(
        element(document, "i", "", `+${file.insertions}`),
        element(document, "b", "", `−${file.deletions}`),
      );
      row.append(counts);
    }
    row.addEventListener("click", () => onOpenFile(file));
    list.append(row);
  }

  const actions = element(document, "div", "session-turn-files-actions");
  if (view.canToggle) {
    const toggle = element(
      document,
      "button",
      "session-turn-files-toggle",
      expanded
        ? t("收起文件列表")
        : tf("展开其余 {count} 个文件", { count: view.hiddenCount }),
    );
    toggle.type = "button";
    toggle.addEventListener("click", onToggle);
    actions.append(toggle);
  }
  if (view.unavailableCount > 0) {
    actions.append(element(
      document,
      "span",
      "session-turn-files-more",
      tf("另有 {count} 个文件", { count: view.unavailableCount }),
    ));
  }
  if (view.unavailableCount > 0) {
    const review = element(document, "button", "session-turn-files-review", t("审阅全部改动"));
    review.type = "button";
    review.addEventListener("click", onReviewAll);
    actions.append(review);
  }

  section.append(heading, list);
  if (actions.childNodes.length > 0) section.append(actions);
  return section;
}
