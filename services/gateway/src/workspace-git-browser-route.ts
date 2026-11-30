import { WorkspaceGitError } from "./workspace-git-command.js";
import { WorkspaceGitBrowserService } from "./workspace-git-browser.js";

const routes = new Set(["git-branches", "git-switch", "git-commit-files", "git-diff"]);
export async function handleWorkspaceGitBrowserRoute(input: {
  method: string; pathname: string; searchParams: URLSearchParams; authorized: boolean;
  readBody: () => Promise<unknown>;
}, service: WorkspaceGitBrowserService) {
  const route = input.pathname.replace(/^\/filesystem\/workspace\//, "");
  if (!routes.has(route)) return null;
  if (!input.authorized) return { statusCode: 401, body: { error: "unauthorized", message: "缺少有效认证信息" } };
  if (input.method !== (route === "git-switch" ? "POST" : "GET")) return { statusCode: 405, body: { error: "method_not_allowed" } };
  try {
    const params = input.searchParams;
    const body = route === "git-switch" ? await input.readBody() : null;
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const workspace = route === "git-switch" ? record.workspacePath : params.get("workspacePath");
    if (typeof workspace !== "string" || !workspace.trim()) throw new WorkspaceGitError("invalid_workspace_path");
    const rawOffset = params.get("offset") ?? "0", rawCursor = params.get("cursor") ?? "0";
    if (![rawOffset, rawCursor].every(value => /^\d{1,10}$/.test(value))) throw new WorkspaceGitError("workspace_git_invalid_cursor");
    let result;
    if (route === "git-switch") {
      if (typeof record.ref !== "string" || (record.expectedHead !== undefined && typeof record.expectedHead !== "string")) {
        throw new WorkspaceGitError("workspace_git_invalid_ref");
      }
      result = await service.switchBranch(workspace, record.ref, record.expectedHead as string | undefined);
    } else if (route === "git-branches") {
      const query = params.get("query") ?? "";
      if (query.length > 256) throw new WorkspaceGitError("workspace_git_invalid_ref");
      result = await service.branches(workspace, query, Number(rawOffset));
    } else if (route === "git-commit-files") result = await service.files(workspace, params.get("commit") ?? "", Number(rawOffset));
    else result = await service.diff({ workspacePath: workspace, path: params.get("path") ?? "",
      originalPath: params.get("originalPath") || undefined, commit: params.get("commit") || undefined,
      group: params.get("group") || undefined, cursor: Number(rawCursor), snapshotId: params.get("snapshotId") || undefined });
    return { statusCode: 200, body: result };
  } catch (error) {
    const code = error instanceof WorkspaceGitError ? error.code : "workspace_git_failed";
    const messages: Record<string, string> = {
      workspace_git_invalid_ref: "分支或提交不存在，请刷新后重试。",
      workspace_git_invalid_path: "文件路径无效。",
      workspace_not_allowed: "工作区不在允许访问范围内。",
      workspace_git_switch_conflict: "无法切换分支：请先处理冲突、可能被覆盖的本地改动，或其他工作区占用的分支。",
      workspace_git_changed: "仓库内容已变化，请刷新后重试。",
      workspace_git_busy: "Git 操作正在进行，请稍后重试。",
      workspace_git_too_large: "本次 Git 内容超过读取容量，请缩小查看范围。",
      workspace_git_timeout: "Git 操作超时，请重试。",
      workspace_git_unsafe_config: "仓库配置暂不支持安全读取。",
    };
    const statusCode = code === "workspace_not_allowed" ? 403 : code === "workspace_git_busy" ? 429
      : code === "workspace_git_timeout" ? 504 : ["workspace_git_switch_conflict", "workspace_git_changed"].includes(code) ? 409
      : code === "workspace_git_too_large" ? 413 : code === "workspace_git_failed" ? 503 : 400;
    return { statusCode, body: { error: code, message: messages[code] ?? "无法读取 Git 数据，请重试。" } };
  }
}
