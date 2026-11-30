export function nextSessionSidePanel(current, requested) {
  return current === requested ? null : requested;
}

export function workspaceGitGroups(entries) {
  const groups = { staged: [], unstaged: [], untracked: [] };
  for (const entry of (Array.isArray(entries) ? entries : [])) {
    if (entry.indexStatus === "?" && entry.worktreeStatus === "?") {
      groups.untracked.push(entry);
    } else {
      // 一个文件可以同时有已暂存和未暂存变更，不能按单一状态归类。
      if (entry.indexStatus && entry.indexStatus !== " ") groups.staged.push(entry);
      if (entry.worktreeStatus && entry.worktreeStatus !== " ") groups.unstaged.push(entry);
    }
  }
  return groups;
}

export function workspaceGitStatusLabel(entry, group) {
  const pair = String(entry.indexStatus || " ") + String(entry.worktreeStatus || " ");
  if (["DD", "AU", "UD", "UA", "DU", "AA", "UU"].includes(pair)) return "冲突";
  if (group === "untracked") return "未跟踪";
  const status = group === "staged" ? entry.indexStatus : entry.worktreeStatus;
  return { M: "修改", A: "新增", D: "删除", R: "重命名", C: "复制", T: "类型变化", U: "冲突" }[status] || "变更";
}

export function mergeWorkspaceGitEntries(previous, added, key) {
  const output = [];
  const seen = new Set();
  for (const items of [previous, added]) {
    for (const entry of Array.isArray(items) ? items : []) {
      const identity = entry?.[key];
      if (typeof identity !== "string" || !identity || seen.has(identity)) continue;
      seen.add(identity);
      output.push(entry);
    }
  }
  return output;
}
