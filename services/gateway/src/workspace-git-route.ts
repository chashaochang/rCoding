import { WorkspaceGitError } from "./workspace-git-command.js";
import { WorkspaceGitStatusService } from "./workspace-git-status.js";
import { WorkspaceGitHistoryService } from "./workspace-git-history.js";

export async function handleWorkspaceGitRoute(input: {
  method: string; pathname: string; searchParams: URLSearchParams; authorized: boolean;
}, service: WorkspaceGitStatusService): Promise<{ statusCode: number; body: unknown } | null> {
  if (input.method !== "GET" || input.pathname !== "/filesystem/workspace/git-status") return null;
  if (!input.authorized) return { statusCode: 401, body: { error: "unauthorized", message: "缺少有效认证信息" } };
  const workspacePath = input.searchParams.get("workspacePath") ?? "";
  const rawOffset = input.searchParams.get("offset") ?? "0";
  const rawLimit = input.searchParams.get("limit") ?? "50";
  if (!workspacePath.trim() || !/^\d{1,10}$/.test(rawOffset) || !/^[1-9]\d{0,9}$/.test(rawLimit)) {
    return { statusCode: 400, body: { error: "invalid_workspace_path", message: "请提供有效工作区和分页参数。" } };
  }
  try {
    const body = await service.load({ workspacePath, offset: Number(rawOffset), limit: Number(rawLimit) });
    return { statusCode: 200, body };
  } catch (error) {
    const code = error instanceof WorkspaceGitError ? error.code : "workspace_git_failed";
    const messages = {
      invalid_workspace_path: "工作区不存在或路径无效。",
      workspace_not_allowed: "工作区、仓库或 Git 元数据不在允许访问范围内。",
      workspace_git_busy: "Git 状态读取繁忙，请稍后重试。",
      workspace_git_timeout: "读取 Git 状态超时，请稍后重试。",
      workspace_git_unavailable: "Gateway 未找到可用的 Git，请安装 Git 后重试。",
      workspace_git_unsafe_config: "仓库包含内容过滤规则或无法安全读取的 Git 设置，暂不提供文件状态。",
      workspace_git_too_large: "变更文件读取量过大，请稍后重试。",
      workspace_git_invalid_ref: "分支或提交不存在。",
      workspace_git_invalid_path: "文件路径无效。",
      workspace_git_switch_conflict: "分支切换失败。",
      workspace_git_changed: "仓库内容已变化，请刷新。",
      workspace_git_failed: "无法读取 Git 状态，请确认仓库可正常访问。",
      workspace_git_invalid_cursor: "提交记录分页无效，请下拉刷新。",
      workspace_git_history_expired: "提交记录已过期，请下拉刷新。",
    };
    const statusCode = code === "workspace_not_allowed" ? 403 : code === "invalid_workspace_path" ? 400
      : code === "workspace_git_busy" ? 429 : code === "workspace_git_timeout" ? 504 : 503;
    return { statusCode, body: { error: code, message: messages[code] } };
  }
}

export async function handleWorkspaceGitHistoryRoute(input: {
  method: string; pathname: string; searchParams: URLSearchParams; authorized: boolean;
}, service: WorkspaceGitHistoryService): Promise<{ statusCode: number; body: unknown } | null> {
  if (input.method !== "GET" || input.pathname !== "/filesystem/workspace/git-history") return null;
  if (!input.authorized) return { statusCode: 401, body: { error: "unauthorized", message: "缺少有效认证信息" } };
  const workspacePath = input.searchParams.get("workspacePath") ?? "";
  const limit = input.searchParams.get("limit") ?? "10";
  const cursor = input.searchParams.get("cursor") ?? "";
  if (!workspacePath.trim() || !/^[1-9]\d{0,9}$/.test(limit) || cursor.length > 1024) {
    return { statusCode: 400, body: { error: "invalid_workspace_path", message: "请提供有效工作区和分页参数。" } };
  }
  try {
    return { statusCode: 200, body: await service.load({ workspacePath, limit: Number(limit), cursor }) };
  } catch (error) {
    const code = error instanceof WorkspaceGitError ? error.code : "workspace_git_failed";
    const messages: Record<string, string> = {
      workspace_not_allowed: "工作区、仓库或 Git 元数据不在允许访问范围内。",
      workspace_git_busy: "Git 记录读取繁忙，请稍后重试。",
      workspace_git_timeout: "读取 Git 提交记录超时，请稍后重试。",
      workspace_git_invalid_cursor: "提交记录分页无效，请下拉刷新。",
      workspace_git_history_expired: "提交记录已过期，请下拉刷新。",
      workspace_git_unsafe_config: "仓库包含无法安全读取的 Git 设置，暂不提供提交记录。",
    };
    const statusCode = code === "workspace_not_allowed" ? 403 : code === "workspace_git_busy" ? 429
      : code === "workspace_git_timeout" ? 504 : code === "workspace_git_history_expired" ? 409
      : code === "workspace_git_invalid_cursor" || code === "invalid_workspace_path" ? 400 : 503;
    return { statusCode, body: { error: code, message: messages[code] ?? "无法读取 Git 提交记录，请稍后重试。" } };
  }
}
