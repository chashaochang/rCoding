import fs from "node:fs";
import path from "node:path";
import type http from "node:http";
import type { ResolvedCodexCommand } from "./codex-command.js";
import {
  CODEX_RECOMMENDED_VERSION,
  probeCodexCliVersion,
  type CodexRuntimeInstaller,
} from "./codex-runtime-installer.js";
import {
  CLAUDE_SDK_RECOMMENDED_VERSION,
  type ClaudeRuntimeInstaller,
} from "./claude-runtime-installer.js";
import type { AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import type { DevecoCodeRuntimeInstaller } from "./deveco-code-runtime-installer.js";
import type { PiAgentSdkInstaller } from "./pi-agent-sdk-installer.js";

export type ManagedRuntimeId = "codex" | "claude-code" | "pi-agent" | "antigravity" | "deveco-code";

export interface RuntimeStatusItem {
  id: ManagedRuntimeId;
  label: string;
  installed: boolean;
  source: string;
  version?: string;
  latestVersion?: string;
  displayCommand: string;
  runtimeDir?: string;
  recommendedVersion?: string;
  installing: boolean;
  canInstall: boolean;
  canUpdate: boolean;
  canRemove: boolean;
  note?: string;
}

export interface RuntimeManagerDependencies {
  codexInstaller: CodexRuntimeInstaller;
  claudeInstaller: ClaudeRuntimeInstaller;
  piInstaller: PiAgentSdkInstaller;
  piRuntimeDir: string;
  antigravityInstaller: AntigravityRuntimeInstaller;
  devecoCodeInstaller: DevecoCodeRuntimeInstaller;
  resolveCodexCommand: () => ResolvedCodexCommand;
  refreshCodexConfig: () => ResolvedCodexCommand;
  stopCodexRuntimes: () => Promise<void>;
  readJsonBody: (req: http.IncomingMessage) => Promise<unknown>;
  writeJson: (res: http.ServerResponse, statusCode: number, payload: unknown) => void;
}

const VALID_RUNTIME_IDS = new Set<ManagedRuntimeId>(["codex", "claude-code", "pi-agent", "antigravity", "deveco-code"]);

function readPiInstalledVersionSync(runtimeDir: string): string | undefined {
  try {
    const current = JSON.parse(fs.readFileSync(path.join(runtimeDir, "current.json"), "utf8")) as { version?: unknown };
    return typeof current.version === "string" ? current.version : undefined;
  } catch {
    return undefined;
  }
}

export async function inspectRuntimeStatus(
  id: ManagedRuntimeId,
  deps: RuntimeManagerDependencies,
  options: { checkUpdate?: boolean } = {},
): Promise<RuntimeStatusItem> {
  if (id === "codex") {
    const resolved = deps.resolveCodexCommand();
    let version = resolved.version;
    if (!version && resolved.available) {
      version = await probeCodexCliVersion(resolved.executable, resolved.argumentPrefix);
    }
    const latestVersion = options.checkUpdate ? await deps.codexInstaller.checkLatestVersion(true) : undefined;
    return {
      id: "codex",
      label: "Codex CLI",
      installed: resolved.available,
      source: resolved.source,
      ...(version ? { version } : {}),
      ...(latestVersion ? { latestVersion } : {}),
      displayCommand: version && resolved.source !== "managed" ? `${resolved.displayCommand} (${version})` : resolved.displayCommand,
      runtimeDir: deps.codexInstaller.runtimeDir,
      recommendedVersion: CODEX_RECOMMENDED_VERSION,
      installing: deps.codexInstaller.installing,
      canInstall: true,
      canUpdate: true,
      canRemove: resolved.source === "managed",
    };
  }

  if (id === "claude-code") {
    const entry = deps.claudeInstaller.findInstalledSync();
    const latestVersion = options.checkUpdate ? await deps.claudeInstaller.checkLatestVersion(true) : undefined;
    return {
      id: "claude-code",
      label: "Claude Code SDK",
      installed: Boolean(entry),
      source: entry?.source ?? "none",
      ...(entry?.version ? { version: entry.version } : {}),
      ...(latestVersion ? { latestVersion } : {}),
      displayCommand: entry ? `${entry.source} @anthropic-ai/claude-agent-sdk@${entry.version}` : "claude-agent-sdk (未安装)",
      runtimeDir: deps.claudeInstaller.runtimeDir,
      recommendedVersion: CLAUDE_SDK_RECOMMENDED_VERSION,
      installing: deps.claudeInstaller.installing,
      canInstall: true,
      canUpdate: true,
      canRemove: entry?.source === "managed",
    };
  }

  if (id === "pi-agent") {
    const installed = await deps.piInstaller.isInstalled();
    const version = installed ? readPiInstalledVersionSync(deps.piRuntimeDir) : undefined;
    return {
      id: "pi-agent",
      label: "Pi Agent SDK",
      installed,
      source: installed ? "managed" : "none",
      ...(version ? { version } : {}),
      displayCommand: installed ? `managed @earendil-works/pi-coding-agent${version ? `@${version}` : ""}` : "pi-coding-agent (未安装)",
      runtimeDir: deps.piRuntimeDir,
      installing: false,
      canInstall: true,
      canUpdate: true,
      canRemove: false,
    };
  }

  if (id === "antigravity") {
    const agy = await deps.antigravityInstaller.getStatus(Boolean(options.checkUpdate));
    return {
      id: "antigravity",
      label: "Antigravity CLI",
      installed: agy.installed,
      source: agy.source,
      ...(agy.version ? { version: agy.version } : {}),
      displayCommand: agy.displayCommand,
      installing: agy.installing,
      canInstall: true,
      canUpdate: agy.installed,
      canRemove: false,
      note: agy.installed ? undefined : "安装后需在宿主机终端运行 agy 完成一次登录。",
    };
  }

  const deveco = await deps.devecoCodeInstaller.getStatus(Boolean(options.checkUpdate));
  return {
    id: "deveco-code",
    label: "DevEco Code",
    installed: deveco.installed,
    source: deveco.source,
    ...(deveco.version ? { version: deveco.version } : {}),
    displayCommand: deveco.displayCommand,
    installing: false,
    canInstall: false,
    canUpdate: false,
    canRemove: false,
    note: deveco.installed ? undefined : "请在本机安装或更新 DevEco Code 后重试。",
  };
}

/**
 * 统一处理 /runtimes 与 /runtimes/:id/{install|update} 路由，覆盖 Codex、Claude Code、Pi Agent、Antigravity。
 */
export async function handleRuntimeManagerRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
  searchParams: URLSearchParams,
  deps: RuntimeManagerDependencies,
): Promise<boolean> {
  const checkUpdate = searchParams.get("checkUpdate") === "1" || searchParams.get("checkUpdate") === "true";

  if (method === "GET" && pathname === "/runtimes") {
    const runtimes = await Promise.all(
      (["codex", "claude-code", "pi-agent", "antigravity", "deveco-code"] as const).map((id) =>
        inspectRuntimeStatus(id, deps, { checkUpdate }),
      ),
    );
    deps.writeJson(res, 200, { runtimes });
    return true;
  }

  const match = pathname.match(/^\/runtimes\/([a-z-]+)(?:\/(install|update))?$/);
  if (!match) return false;
  const id = match[1] as ManagedRuntimeId;
  const action = match[2] as "install" | "update" | undefined;
  if (!VALID_RUNTIME_IDS.has(id)) return false;

  if (method === "GET" && !action) {
    const runtime = await inspectRuntimeStatus(id, deps, { checkUpdate });
    deps.writeJson(res, 200, { runtime });
    return true;
  }

  if (method === "POST" && (action === "install" || action === "update")) {
    let requestedVersion: string | undefined;
    try {
      const body = await deps.readJsonBody(req);
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const raw = (body as Record<string, unknown>).version;
        if (typeof raw === "string" && raw.trim()) requestedVersion = raw.trim();
      }
    } catch {
      // 允许空请求体触发默认安装或更新。
    }

    try {
      if (id === "codex") {
        if (action === "update") {
          await deps.codexInstaller.updateToLatest();
          await deps.stopCodexRuntimes();
        } else {
          await deps.codexInstaller.ensureInstalled(requestedVersion ?? CODEX_RECOMMENDED_VERSION);
        }
        deps.refreshCodexConfig();
      } else if (id === "claude-code") {
        if (action === "update") await deps.claudeInstaller.updateToLatest();
        else await deps.claudeInstaller.ensureInstalled(requestedVersion ?? CLAUDE_SDK_RECOMMENDED_VERSION);
      } else if (id === "pi-agent") {
        await deps.piInstaller.load();
      } else if (id === "antigravity") {
        if (action === "update") await deps.antigravityInstaller.update();
        else await deps.antigravityInstaller.install();
      } else if (id === "deveco-code") {
        // DevEco Code CLI 随 HAP 分发，安装与更新不在 Gateway 内提供。
        deps.writeJson(res, 400, { error: "deveco_code_install_unsupported", message: "DevEco Code 请通过 DevEco Code 自身渠道安装或更新。" });
        return true;
      }
      const runtime = await inspectRuntimeStatus(id, deps, { checkUpdate: false });
      deps.writeJson(res, 200, { ok: true, runtime });
    } catch (error) {
      const code = error instanceof Error ? error.message : `${id}_${action}_failed`;
      const status = code.includes("invalid_version") ? 400 : 500;
      deps.writeJson(res, status, {
        error: code,
        message: `${action === "update" ? "更新" : "安装"} ${id} 运行时失败，请检查网络连接后重试。`,
      });
    }
    return true;
  }

  if (method === "DELETE" && !action) {
    try {
      if (id === "codex") {
        await deps.stopCodexRuntimes();
        await deps.codexInstaller.remove();
        deps.refreshCodexConfig();
      } else if (id === "claude-code") {
        await deps.claudeInstaller.remove();
      } else {
        deps.writeJson(res, 400, { error: "runtime_remove_unsupported", message: `${id} 暂不支持通过 Gateway 卸载。` });
        return true;
      }
      const runtime = await inspectRuntimeStatus(id, deps);
      deps.writeJson(res, 200, { ok: true, runtime });
    } catch (error) {
      const code = error instanceof Error ? error.message : `${id}_remove_failed`;
      deps.writeJson(res, code.includes("in_progress") ? 409 : 500, {
        error: code,
        message: `卸载 ${id} 运行时失败。`,
      });
    }
    return true;
  }

  return false;
}
