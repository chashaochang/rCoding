// 这里只识别文件链接，不授予文件权限；实际工作区、worktree 和符号链接检查均由 Gateway 完成。
export function sessionLocalFileHref(value, workspacePath, origin = globalThis.location?.origin) {
  let href = String(value || "").trim();
  if (!href || !String(workspacePath || "").trim()) return "";
  if (/^https?:/i.test(href)) {
    try {
      const url = new URL(href);
      if (!origin || url.origin !== new URL(origin).origin || url.username || url.password || url.search) return "";
      href = url.pathname + url.hash;
    } catch { return ""; }
  }
  let decoded;
  try { decoded = decodeURIComponent(href); } catch { return ""; }
  if (!decoded || /^[#?]/.test(decoded) || /[\0-\x1f]/.test(decoded)
    || /^(?:\/[/\\]|\\\\)/.test(decoded)) return "";
  if (/^file:/i.test(decoded)) {
    try {
      const url = new URL(href);
      return (!url.hostname || url.hostname === "localhost") && !url.search ? href : "";
    } catch { return ""; }
  }
  if (/^[A-Za-z]:[\\/]/.test(decoded)) return href;
  const locationSuffix = /^[^/\\]+\.[A-Za-z\d][A-Za-z\d._-]*:\d+(?::\d+)?$/.test(decoded);
  if (/^[A-Za-z][A-Za-z\d+.-]*:/.test(decoded) && !locationSuffix) return "";
  // Gateway 自有网页和稳定下载入口仍按网页处理，不能误判成服务器磁盘路径。
  if (/^\/(?:rcoding|rcodex|console|auth|healthz)(?:[/?#]|$)/i.test(decoded)) return "";
  if (decoded.startsWith("/")) return decoded !== "/" ? href : "";
  return decoded.startsWith("./") || decoded.includes("/") || decoded.includes("\\")
    || /\.[A-Za-z\d][A-Za-z\d._-]*(?::\d+(?::\d+)?)?(?:#L\d+(?:C\d+)?)?$/i.test(decoded) ? href : "";
}

export function sessionFileParams(values, worktreePath = "") {
  const params = new URLSearchParams(values);
  if (worktreePath) params.set("worktreePath", worktreePath);
  return params;
}

export function isSessionLocalFileHref(value, workspacePath, origin) {
  return Boolean(sessionLocalFileHref(value, workspacePath, origin));
}
