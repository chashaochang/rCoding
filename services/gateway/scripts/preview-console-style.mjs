/** 只读视觉验收：提供已构建的真实 Console 和固定样例；不加载 Gateway 配置，不代理请求。 */
import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { WebSocketServer } from "ws";
import { serveConsoleAsset } from "../src/console-static.ts";

const adminPreview = process.argv.includes("--admin");
const assetsDir = path.resolve(import.meta.dirname, adminPreview ? "../src/console-assets" : "../dist/console-assets");
const host = process.env.CONSOLE_PREVIEW_HOST || "127.0.0.1";
const port = Number(process.env.CONSOLE_PREVIEW_PORT || 8894);
const workspacePath = "/workspace/atlas";
const catalogPath = "/workspace/catalog";
const timestamp = "2026-11-20T01:35:00Z";
const imageExample = adminPreview ? `\n\n![rCoding](data:image/png;base64,${readFileSync(path.join(assetsDir, "app-icon.png")).toString("base64")})` : "";
const conversations = [
  ["review", "搜索质量评估", "比较六组检索结果。重点看标题命中、重复条目与响应耗时。",
    "已按同一组查询复核六个索引。下表分别列出检索条数、标题命中率与响应耗时。\n\n## 六组索引的复核结果\n\n**标题命中率只统计前十条结果**，不代表整个索引的完整度。\n\n| 索引 | 样本数 | 标题命中 | 重复条目 | 平均耗时 | 状态 |\n|---|---:|---:|---:|---:|---|\n| Atlas | 120 | 92% | 2 | 58 ms | 已复核 |\n| 文档目录 | 80 | 89% | 0 | 41 ms | 已复核 |\n| 技术笔记 | 64 | 81% | 1 | 46 ms | 已复核 |\n| 发布记录 | 48 | 88% | 0 | 36 ms | 已复核 |\n| 设计讨论 | 72 | 83% | 3 | 53 ms | 已复核 |\n| 归档索引 | 56 | 79% | 2 | 45 ms | 待复核 |\n\n**下一步：**\n\n- 对同名条目保留来源和更新时间。\n- 在相同输入下复测中文标题与英文缩写。"],
  ["search", "搜索结果的排序", "同一个关键词，有时标题完全相同的结果反而排在后面。应该先查哪里？",
    "## 先核对排序顺序\n\n标题完全匹配时，应当排在只匹配摘要的结果之前。可以从 `src/search/rank.ts` 的比较函数开始。\n\n```ts\nconst rank = (doc: Result, query: string) =>\n  doc.title === query ? 2 : doc.summary.includes(query) ? 1 : 0;\n```\n\n**复查两个边界：** 同分时保留原顺序；输入为空时不参与排名。用同一组样本测试中文标题、英文缩写和混合路径。"],
  ["index", "索引更新的时机", "文件保存之后什么时候刷新索引？", "保存成功后再刷新索引。合并同一文件的连续保存，避免重复读取。"],
  ["notes", "整理本周变更", "把这周的修改分两类。", "## 本周变更\n\n- 搜索：增加标题精确匹配。\n- 索引：合并同一文件的重复更新。"],
  ["layout", "核对移动端长标题、状态与折叠后的阅读位置", "复核窄屏布局。", "已记录布局样例。"],
  ["cache", "缓存命中率", "检查索引。", "已记录缓存样例。"],
  ["requests", "确认检索范围", "需要我确认哪些内容？", "请选择本次检索的范围。"],
];
const sessions = conversations.map(([id, title, prompt]) => ({
  id, title, displayName: title, prompt, latestPrompt: prompt, workspacePath, status: "completed", canResume: true,
  provider: "codex", providerConfigId: "sample", sessionType: "development", providerSessionId: `sample-${id}`,
  modelOverride: "atlas", createdAt: timestamp, lastUpdatedAt: timestamp, lastCompletedTurnId: "turn1",
}));
sessions.find(s => s.id === "index").pinnedAt = timestamp;
for (const session of sessions) {
  session.workspacePath = ["index", "cache"].includes(session.id) ? catalogPath : workspacePath;
}
sessions.find(s => s.id === "requests").status = "waiting-approval";
const firstId = process.env.CONSOLE_PREVIEW_SESSION === "review" ? "review" : "search";
const models = [{ id: "atlas", label: "Atlas" }, { id: "atlas-small", label: "Atlas Small" }];
const provider = { provider: "codex", providerConfigId: "sample", label: "Atlas", enabled: true, defaultModel: "atlas", models };
const summary = { gateway: { version: "1.5.42", timestamp }, workspaces: [{ id: workspacePath }, { id: catalogPath }],
  models: { providers: [provider] }, usage: {}, diagnostics: [], approvals: [] };
function events(id) {
  const [, , prompt, text] = conversations.find(row => row[0] === id);
  const wrap = (type, payload) => ({ message: { type, sessionId: id, timestamp, payload: { sessionId: id, ...payload } } });
  return [
    wrap("session-user-input", { prompt, turnId: "turn1" }),
    wrap("session-output", { stream: "event", eventType: "item/completed", jsonPayload: { turnId: "turn1",
      item: { id: "answer1", type: "agentMessage", phase: "final_answer", text: text + imageExample } } }),
    wrap("session-output", { stream: "event", eventType: "turn/completed", jsonPayload: { turn: { id: "turn1", status: "completed" } } }),
  ];
}
const server = http.createServer(async (req, res) => {
  const json = (status, data) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  };
  try {
    if (!["GET", "HEAD"].includes(req.method)) return json(405, { error: "preview_read_only" });
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(`<!doctype html><meta charset="utf-8"><script>
        localStorage.setItem("rcodexConsoleToken:"+location.origin,"sample");
        sessionStorage.setItem("rcodexConsoleView","${adminPreview && url.searchParams.get("view") !== "sessions" ? "providers" : "sessions"}");
        if (!sessionStorage.getItem("rcodexConsoleSessionTabs"))
          sessionStorage.setItem("rcodexConsoleSessionTabs",JSON.stringify({order:["${firstId}"],activeId:"${firstId}"}));
        location.replace("/console");</script>`);
    }
    if (await serveConsoleAsset(req, res, url.pathname, { assetsDir })) return;
    // 管理页只读样例：仅返回合成配置，不接触宿主 Provider 或调度任务。
    if (adminPreview) {
      const providers = [{ id: "sample", displayName: "Atlas", providerName: "atlas", type: "openai-compatible",
        enabled: true, hasApiKey: false, baseUrl: "https://example.invalid/v1", models: models.map(m => m.id), defaultModel: "atlas" }];
      const fixtures = {
        "/providers": { providers },
        "/importable-threads": { threads: Array.from({ length: 30 }, (_, i) => {
          const [, title, prompt] = conversations[i % conversations.length];
          return { id: `history-${i}`, provider: i % 4 ? "codex" : "claude-code",
            workspacePath: i < 20 ? workspacePath : "/workspace/mobile", updatedAt: timestamp,
            title: i < 3 ? title : `${title} · ${i}`, preview: i === 0 ? title : i % 3 ? prompt : "",
            hasReplayableHistory: i !== 2 };
        }) },
        "/schedule-options": { providers, channels: [], workspaces: summary.workspaces },
        "/schedules": { items: [{ id: "sample-review", name: "每日代码巡检", status: "active", executionMode: "development",
          workspaceId: workspacePath, providerDisplayName: "Atlas", model: "atlas", prompt: "归纳工作区最近变更和测试结果。", trigger: { type: "cron", expression: "0 9 * * 1-5", timezone: "Asia/Shanghai" } }], total: 1 },
        "/extensions/sources": { sources: [{ sourceId: "codex:sample", displayName: "Atlas", enabled: true, availability: "available",
          runtimeType: "codex", categories: [{ id: "skills", label: "技能", mode: "read", requiresWorkspace: false }] }] },
        "/memory/config": { available: true, config: { mode: "automatic", revision: 1 } },
        "/memory/options": { providers, projects: [] },
        "/memory/graph": { items: [], counts: {}, total: 0 },
      };
      if (fixtures[url.pathname]) return json(200, fixtures[url.pathname]);
      if (url.pathname.startsWith("/extensions/sources/")) return json(200, { mode: "read", items: [
        { id: "review", name: "code-review", displayName: "代码审查", description: "检查最近变更和回归风险。", status: "available", enabled: true },
      ] });
    }
    if (url.pathname === "/console-api/summary") return json(200, summary);
    if (url.pathname === "/protocol") return json(200, { capabilities: { assistantSessions: { supported: true } } });
    if (url.pathname === "/filesystem/roots") return json(200, { roots: [workspacePath, catalogPath], defaultRoot: workspacePath });
    if (url.pathname === "/sessions") {
      const items = url.searchParams.get("visibility") === "hidden" ? [] : sessions;
      return json(200, { items, hasMore: false, summary: { totalCount: items.length } });
    }
    if (url.pathname.endsWith("/agent-presets")) return json(200, { presets: [] });
    const [, resource, id, child] = url.pathname.split("/");
    const session = resource === "sessions" && sessions.find(s => s.id === id);
    if (session && child === "workbench") return json(200, { session, events: { events: events(id), hasMore: false },
      overview: { counts: { turns: 1 } },
      tokenUsage: id === "review" ? { totalTokens: 8200, totalInputTokens: 7400, totalCachedInputTokens: 2500,
        totalOutputTokens: 800, totalReasoningOutputTokens: 240, lastEventTokens: 7350, modelContextWindow: 64000 } : null,
      approvals: id === "requests" ? [{ id: "sample-approval", status: "pending", summary: "读取项目目录", command: "ls docs" }] : [], inputRequests: [] });
    if (session && child === "events") return json(200, { events: events(id), hasMore: false });
    if (session && child === "timeline") return json(200, { items: [], hasMore: false, latestSequence: 0 });
    if (session && !child) return json(200, { session });
    return json(200, {});
  } catch { if (!res.headersSent) json(500, { error: "preview_failed" }); else res.destroy(); }
});
const ws = new WebSocketServer({ server, maxPayload: 4096 });
ws.on("connection", (socket, req) => {
  socket.on("error", () => {});
  if (req.url.startsWith("/console")) socket.send(JSON.stringify({ type: "console-snapshot", payload: { summary } }));
});
server.listen(port, host, () => console.info(`Console 样例：http://${host}:${port}/`));
