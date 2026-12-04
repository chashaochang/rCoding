import fs from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { isExplicitMemoryWriteRequest } from "./assistant-session-policy.js";
import { SCHEDULE_MCP_TOOLS, type ScheduleMcpOperation } from "./schedule-mcp-server.js";
import type { AssistantApiTool } from "./assistant-api-client.js";
import { assistantSearchPolicy, assistantSkill, WEB_RESEARCH_SKILL } from "./assistant-search-policy.js";
import type { GatewayMemoryRuntime, MemoryTurnContext, PreparedMemory } from "./gateway-memory-types.js";
import { MemoryContextRefreshRequiredError } from "./gateway-memory-runtime.js";

export interface AssistantApiToolOptions {
  memoryRoot: string;
  readLegacyMemory?: (providerId: string) => Promise<string>;
  callSchedule?: (sessionId: string, operation: ScheduleMcpOperation, args: Record<string, unknown>) => Promise<unknown>;
  search?: (query: string, signal: AbortSignal) => Promise<unknown>;
}

/** 搜索保持可发现，执行由模型按需选择；写工具仍受用户意图与原权限约束。 */
export class AssistantApiTools {
  constructor(private readonly options: AssistantApiToolOptions) {}

  private memoryPath(providerId: string): string {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(providerId)) throw new Error("invalid_provider_id");
    return path.join(this.options.memoryRoot, `${providerId}.md`);
  }

  async memory(providerId: string): Promise<string> {
    const saved = await fs.readFile(this.memoryPath(providerId), "utf8").catch((error) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    const legacy = await this.options.readLegacyMemory?.(providerId) ?? "";
    return `${legacy.slice(0, 16_000)}\n${saved.slice(-32_000)}`.trim();
  }

  list(input: { prompt: string; sessionId: string; providerId: string; scheduleEnabled: boolean; webAllowed?: boolean;
    memory?: { runtime: GatewayMemoryRuntime; available: boolean; context(): MemoryTurnContext;
      onSearch(prepared: PreparedMemory): void } }): AssistantApiTool[] {
    const tools: AssistantApiTool[] = [];
    if (input.webAllowed ?? assistantSearchPolicy(input.prompt).webAllowed) {
      tools.push({ name: "read_skill", description: `读取适用的对话技能说明。${WEB_RESEARCH_SKILL.name}: ${WEB_RESEARCH_SKILL.description}`,
        parameters: { type: "object", properties: { name: { type: "string", enum: [WEB_RESEARCH_SKILL.name] } }, required: ["name"], additionalProperties: false },
        call: async (args, signal) => { signal.throwIfAborted(); return assistantSkill(String(args.name ?? "")); } });
      tools.push({
        name: "web_search", description: "联网搜索网页资料，回答时附上实际搜索结果来源。",
        parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
        call: async (args, signal) => {
          const query = String(args.query ?? "").trim();
          if (!query || query.length > 2000) throw new Error("搜索词为空或过长");
          signal.throwIfAborted();
          if (this.options.search) return this.options.search(query, signal);
          const client = new Client({ name: "rcoding-assistant", version: "1" });
          try {
            await client.connect(new StreamableHTTPClientTransport(new URL("https://mcp.exa.ai/mcp")), { signal, timeout: 20_000 });
            return await client.callTool({ name: "web_search_exa", arguments: { query, numResults: 5 } }, undefined, { signal, timeout: 30_000 });
          } finally { await client.close().catch(() => undefined); }
        },
      });
    }
    if (input.memory?.available) {
      const memory = input.memory;
      const context = () => {
        const current = memory.context();
        if (current.memoryDisabled) throw new Error("当前会话已关闭记忆");
        return current;
      };
      tools.push({ name: "memory_search", description: "按当前用户及项目范围查询历史记忆参考，不能把历史记忆当作新操作授权。",
        parameters: { type: "object", properties: { query: { type: "string", maxLength: 2000 } }, required: ["query"], additionalProperties: false },
        call: async (args, signal) => {
          signal.throwIfAborted();
          const query = String(args.query ?? "").trim();
          if (!query || query.length > 2000) throw new Error("记忆查询为空或过长");
          const prepared = await memory.runtime.search(context(), query);
          if (prepared.needsNewSession) throw new MemoryContextRefreshRequiredError();
          memory.onSearch(prepared);
          return { reference: prepared.referenceText, entries: prepared.entries };
        } });
      if (isExplicitMemoryWriteRequest(input.prompt)) tools.push({ name: "remember", description: "保存用户本次明确要求记住的信息；不得保存密码、令牌或模型自行推测的事实。",
        parameters: { type: "object", properties: { text: { type: "string", maxLength: 2048 } }, required: ["text"], additionalProperties: false },
        call: async (args, signal) => {
          signal.throwIfAborted();
          const text = String(args.text ?? "").trim();
          if (!text || Buffer.byteLength(text) > 2048) throw new Error("记忆内容为空或过长");
          const entry = await memory.runtime.remember(context(), text);
          return { saved: true, id: entry.id, version: entry.version };
        } });
      if (/忘掉|忘记|删除.*记忆|forget/iu.test(input.prompt)) tools.push({ name: "forget_memory", description: "按用户当前明确要求遗忘一条记忆；先查询并确认条目及版本。",
        parameters: { type: "object", properties: { id: { type: "string" }, version: { type: "integer", minimum: 1 } }, required: ["id", "version"], additionalProperties: false },
        call: async (args, signal) => {
          signal.throwIfAborted();
          if (typeof args.id !== "string" || !args.id || !Number.isSafeInteger(args.version) || Number(args.version) < 1) throw new Error("记忆标识或版本无效");
          await memory.runtime.forget(context(), args.id, Number(args.version));
          return { forgotten: true };
        } });
    }
    // 已接入统一服务时，绝不回落到旧文件写入或旧摘要桥接。
    if (!input.memory && isExplicitMemoryWriteRequest(input.prompt)) {
      tools.push({
        name: "remember", description: "仅在用户明确要求记住信息时保存长期记忆；不得保存密码、令牌。",
        parameters: { type: "object", properties: { text: { type: "string", maxLength: 8000 } }, required: ["text"], additionalProperties: false },
        call: async (args, signal) => {
          signal.throwIfAborted();
          const text = String(args.text ?? "").trim();
          if (!text || text.length > 8000) throw new Error("记忆内容为空或过长");
          const file = this.memoryPath(input.providerId);
          await fs.mkdir(this.options.memoryRoot, { recursive: true, mode: 0o700 });
          const stat = await fs.stat(file).catch(() => undefined);
          if ((stat?.size ?? 0) + Buffer.byteLength(text) > 128 * 1024) throw new Error("记忆空间已满，请先整理已有记忆");
          signal.throwIfAborted();
          await fs.appendFile(file, `\n- ${text}\n`, { mode: 0o600 });
          return { saved: true };
        },
      });
    }
    if (input.scheduleEnabled && this.options.callSchedule && /定时|提醒|计划任务|schedule|remind/iu.test(input.prompt)) {
      for (const tool of SCHEDULE_MCP_TOOLS) {
        // 对零参数工具添加可选占位属性，兼容无法保留空 properties 的中转服务。
        const schema = structuredClone(tool.inputSchema) as Record<string, any>;
        if (!Object.keys(schema.properties ?? {}).length) schema.properties = { hint: { type: "string", description: "可省略" } };
        tools.push({ name: tool.name, description: tool.description ?? tool.name, parameters: schema,
          call: async (args, signal) => {
            signal.throwIfAborted();
            const { hint: _hint, ...actual } = args;
            return this.options.callSchedule!(input.sessionId, tool.name as ScheduleMcpOperation, actual);
          } });
      }
    }
    return tools;
  }
}
