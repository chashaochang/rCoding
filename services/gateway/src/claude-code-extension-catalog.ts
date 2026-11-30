import type { GatewayExtensionList } from "./codex-extension-service.js";
import type { ClaudeCodeRuntimeConfig } from "./claude-code-config.js";
import type {
  ClaudeExtensionSnapshot,
} from "./claude-code-runtime-client.js";
import type { GatewayRuntimeExtensionItem } from "./extension-center-types.js";

const SNAPSHOT_CACHE_TTL_MS = 30_000;
const MAX_SNAPSHOT_CACHE_ENTRIES = 16;
const MAX_ACTIVE_PROBES = 2;
const MAX_PENDING_PROBES = 16;
const MAX_ITEMS = 500;
const MAX_NAME_CHARS = 240;
const MAX_DESCRIPTION_CHARS = 800;

export interface ClaudeExtensionInspector {
  inspectExtensions(
    runtimeConfig: ClaudeCodeRuntimeConfig,
    workspacePath: string,
  ): Promise<ClaudeExtensionSnapshot>;
}

export type ClaudeExtensionCategory = "skills" | "agents" | "mcp";

type CatalogSnapshot = Record<ClaudeExtensionCategory, GatewayExtensionList<GatewayRuntimeExtensionItem>>;

interface SnapshotCacheEntry {
  expiresAt: number;
  value: CatalogSnapshot;
}

/**
 * 通过 Claude CLI 控制通道读取扩展目录，与真实会话看到的内容一致。
 * Skills / Agents / MCP 三个分类共用一次探测：每次探测都要拉起一个 CLI 进程，
 * 按 Provider 修订号与工作区缓存 30 秒，并合并并发请求，避免切换分类时重复起进程。
 */
export class ClaudeCodeExtensionCatalog {
  private readonly snapshots = new Map<string, SnapshotCacheEntry>();
  private readonly inFlight = new Map<string, Promise<CatalogSnapshot>>();
  private readonly waiting: Array<() => void> = [];
  private activeProbes = 0;

  constructor(
    private readonly inspector: ClaudeExtensionInspector,
    private readonly now: () => number = Date.now,
  ) {}

  async list(
    runtimeConfig: ClaudeCodeRuntimeConfig,
    revision: string,
    workspacePath: string,
    category: ClaudeExtensionCategory,
    refresh = false,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>> {
    const snapshot = await this.snapshot(runtimeConfig, revision, workspacePath, refresh);
    return snapshot[category];
  }

  private snapshot(
    runtimeConfig: ClaudeCodeRuntimeConfig,
    revision: string,
    workspacePath: string,
    refresh: boolean,
  ): Promise<CatalogSnapshot> {
    const key = `${revision}\0${workspacePath}`;
    // 强制刷新只绕过已完成缓存；三类刷新和普通读取仍合并到同一个在途请求。
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const now = this.now();
    const cached = this.snapshots.get(key);
    if (!refresh && cached && cached.expiresAt > now) {
      return Promise.resolve(cached.value);
    }
    if (this.inFlight.size >= MAX_PENDING_PROBES) {
      return Promise.reject(new Error("Claude 扩展目录繁忙，请稍后重试"));
    }
    const promise = this.inspect(runtimeConfig, workspacePath).then((value) => {
      const completedAt = this.now();
      this.snapshots.delete(key);
      this.snapshots.set(key, { expiresAt: completedAt + SNAPSHOT_CACHE_TTL_MS, value });
      for (const [cacheKey, entry] of this.snapshots) {
        if (entry.expiresAt <= completedAt) this.snapshots.delete(cacheKey);
      }
      while (this.snapshots.size > MAX_SNAPSHOT_CACHE_ENTRIES) {
        const oldest = this.snapshots.keys().next().value;
        if (typeof oldest !== "string") break;
        this.snapshots.delete(oldest);
      }
      return value;
    }).finally(() => { this.inFlight.delete(key); });
    this.inFlight.set(key, promise);
    return promise;
  }

  private async inspect(runtime: ClaudeCodeRuntimeConfig, cwd: string): Promise<CatalogSnapshot> {
    // 缓存条数不等于进程数：单独限制同时探测数，并将等待队列计入总在途上限。
    if (this.activeProbes >= MAX_ACTIVE_PROBES) {
      await new Promise<void>((resolve) => { this.waiting.push(resolve); });
    } else {
      this.activeProbes += 1;
    }
    try {
      const raw = await this.inspector.inspectExtensions(runtime, cwd);
      // 缓存只保留有界展示字段，丢弃原始 MCP 工具 schema、配置等大对象。
      return {
        skills: boundedList(skillItems(raw)),
        agents: boundedList(agentItems(raw)),
        mcp: boundedList(mcpItems(raw)),
      };
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.activeProbes -= 1;
    }
  }
}

// CLI 在非内置命令的描述末尾追加来源，例如 "Review code (user)"、"Deploy (plugin-name)"。
const SKILL_SOURCE_SUFFIX = /\s*\(([^()]+)\)\s*$/;

function* skillItems(snapshot: ClaudeExtensionSnapshot): Generator<GatewayRuntimeExtensionItem> {
  for (const command of snapshot.commands) {
    // 内置斜杠命令（/clear、/compact 等）不是用户扩展。
    if (command.builtin === true) continue;
    const name = bounded(command.name, MAX_NAME_CHARS);
    if (!name) continue;
    const rawDescription = typeof command.description === "string" ? command.description : "";
    const match = rawDescription.match(SKILL_SOURCE_SUFFIX);
    const origin = match?.[1]?.trim() ?? "";
    const description = match ? rawDescription.slice(0, match.index) : rawDescription;
    const scope = commandScope(origin);
    yield {
      kind: "claude-skill",
      id: `skill:${scope ?? "other"}:${name}`,
      name,
      displayName: `/${name}`,
      ...optionalDescription(description),
      ...(scope ? { scope } : {}),
      // 插件来源保留插件名，帮助用户分辨同名 Skill。
      ...(scope === "package" && origin ? { pluginName: bounded(origin, MAX_NAME_CHARS) } : {}),
      modelInvocable: true,
    };
  }
}

function commandScope(origin: string): GatewayRuntimeExtensionItem["scope"] | undefined {
  if (!origin) return undefined;
  if (origin === "user") return "global";
  if (origin === "project" || origin === "local") return "workspace";
  if (origin === "managed" || origin === "policy") return "deployment";
  return "package";
}

// SDK 不返回 Agent 来源；这些是 Claude Code 自带的子 Agent。
const BUILTIN_AGENT_NAMES = new Set([
  "claude",
  "general-purpose",
  "Explore",
  "Plan",
  "statusline-setup",
  "output-style-setup",
]);

function* agentItems(snapshot: ClaudeExtensionSnapshot): Generator<GatewayRuntimeExtensionItem> {
  // 先用户项再内置项；按需生成前 501 项，不先映射、排序整个原始数组。
  for (const builtinPass of [false, true]) {
    for (const agent of snapshot.agents) {
      const name = bounded(agent.name, MAX_NAME_CHARS);
      if (!name) continue;
      const builtin = BUILTIN_AGENT_NAMES.has(name);
      if (builtin !== builtinPass) continue;
      const model = bounded(agent.model, MAX_NAME_CHARS);
      yield {
        kind: "claude-agent",
        id: `agent:${name}`,
        name,
        ...optionalDescription(agent.description),
        ...(builtin ? { scope: "builtin" as const, isDefault: true } : {}),
        ...(model && model !== "inherit" ? { model } : {}),
      };
    }
  }
}

function* mcpItems(snapshot: ClaudeExtensionSnapshot): Generator<GatewayRuntimeExtensionItem> {
  for (const server of snapshot.mcpServers) {
    const name = bounded(server.name, MAX_NAME_CHARS);
    if (!name) continue;
    const origin = typeof server.source === "string" ? server.source : server.scope ?? "";
    const scope = mcpScope(origin);
    const toolCount = Array.isArray(server.tools) ? server.tools.length : 0;
    const error = server.status === "failed" ? bounded(server.error, MAX_DESCRIPTION_CHARS) : "";
    yield {
      kind: "claude-mcp",
      id: `mcp:${scope ?? "other"}:${name}`,
      name,
      ...(error
        ? { description: error }
        : toolCount > 0
          ? { description: `${toolCount} 个工具` }
          : {}),
      ...(scope ? { scope } : {}),
      status: server.status,
      enabled: server.status !== "disabled",
    };
  }
}

function mcpScope(origin: string): GatewayRuntimeExtensionItem["scope"] | undefined {
  if (origin === "user") return "global";
  if (origin === "project" || origin === "local") return "workspace";
  if (origin === "plugin") return "package";
  if (origin === "managed" || origin === "enterprise") return "deployment";
  if (origin === "sdk") return "gateway";
  return undefined;
}

function boundedList(
  source: Iterable<GatewayRuntimeExtensionItem>,
): GatewayExtensionList<GatewayRuntimeExtensionItem> {
  const items: GatewayRuntimeExtensionItem[] = [];
  for (const item of source) {
    if (items.length === MAX_ITEMS) return { items, truncated: true, errors: [] };
    items.push(item);
  }
  return { items, truncated: false, errors: [] };
}

function optionalDescription(value: unknown): { description?: string } {
  const description = bounded(value, MAX_DESCRIPTION_CHARS);
  return description ? { description } : {};
}

function bounded(value: unknown, maxChars: number): string {
  if (typeof value !== "string") return "";
  const text = value.trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}
