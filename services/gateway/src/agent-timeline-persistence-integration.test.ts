import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentContentStore } from "./agent-content-store.js";
import { AgentTimelineStore } from "./agent-timeline-store.js";
import { ApprovalStore } from "./approval-store.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import type { ServerMessage } from "./protocol.js";
import { SessionHistoryStore } from "./session-history.js";
import type { RemoteSession } from "./session.js";
import { SessionStore } from "./session-store.js";

type ClaudeListener = (event: {
  type: "agent-runtime";
  sessionId: string;
  event: {
    type: "timeline";
    eventId: string;
    sessionId: string;
    turnId: string;
    occurredAt: string;
    mutation:
      | {
          itemId: string;
          operation: "create";
          item: {
            itemId: string;
            sessionId: string;
            turnId: string;
            kind: "reasoning";
            text: string;
            status: "streaming";
            createdAt: string;
            updatedAt: string;
          };
        }
      | {
          itemId: string;
          operation: "append";
          field: "text";
          delta: string;
        };
  };
}) => void;

function session(): RemoteSession {
  return {
    id: "session-1",
    provider: "claude-code",
    providerSessionId: "claude-session-1",
    title: "超长思考测试",
    workspacePath: "/workspace",
    status: "running",
    activeTurnId: "turn-1",
    canResume: true,
    resumeStatus: "resumable",
    command: "claude",
    args: ["agent-sdk", "query"],
    prompt: "请完整思考",
    createdAt: "2026-09-07T00:00:00.000Z",
    lastUpdatedAt: "2026-09-07T00:00:00.000Z",
  };
}

function createManager(root: string): {
  manager: CodexSessionManager;
  emit: (event: Parameters<ClaudeListener>[0]) => void;
} {
  let listener: ClaudeListener | undefined;
  const claudeClient = {
    onEvent: (next: ClaudeListener) => {
      listener = next;
      return () => undefined;
    },
  };
  const appServerClient = {
    onNotification: (_listener: (message: ServerMessage) => void) => undefined,
    onServerRequest: (_listener: (message: unknown) => void) => undefined,
  };
  const timelineStore = new AgentTimelineStore(path.join(root, "timeline"));
  const contentStore = new AgentContentStore(path.join(root, "content"));
  const manager = new CodexSessionManager(
    loadGatewayConfig({ GATEWAY_DATA_DIR: root }),
    new SessionStore([session()]),
    new ApprovalStore(),
    new InputRequestStore(),
    new SessionHistoryStore(),
    appServerClient as never,
    claudeClient as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { timelineStore, contentStore },
  );
  return {
    manager,
    emit: (event) => listener?.(event),
  };
}

test("Claude 超长 thinking 在 Gateway 重启后恢复 sequence 并继续完整追加", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-agent-integration-"));
  try {
    const initialText = "思考🙂".repeat(20_000);
    const first = createManager(root);
    first.emit({
      type: "agent-runtime",
      sessionId: "session-1",
      event: {
        type: "timeline",
        eventId: "reasoning-create",
        sessionId: "session-1",
        turnId: "turn-1",
        occurredAt: "2026-09-07T00:00:00.000Z",
        mutation: {
          itemId: "reasoning-1",
          operation: "create",
          item: {
            itemId: "reasoning-1",
            sessionId: "session-1",
            turnId: "turn-1",
            kind: "reasoning",
            text: initialText,
            status: "streaming",
            createdAt: "2026-09-07T00:00:00.000Z",
            updatedAt: "2026-09-07T00:00:00.000Z",
          },
        },
      },
    });
    await first.manager.flushAgentPersistence();
    const firstItem = first.manager.listAgentTimelineItems("session-1", 10)[0];
    assert.equal(firstItem?.lastSequence, 1);
    assert.ok(firstItem?.contentRefs?.text);
    assert.ok(Buffer.byteLength(firstItem?.text ?? "", "utf8") <= 64 * 1024);

    const second = createManager(root);
    const delta = "\n继续深入分析。";
    second.emit({
      type: "agent-runtime",
      sessionId: "session-1",
      event: {
        type: "timeline",
        eventId: "reasoning-append",
        sessionId: "session-1",
        turnId: "turn-1",
        occurredAt: "2026-09-07T00:00:01.000Z",
        mutation: {
          itemId: "reasoning-1",
          operation: "append",
          field: "text",
          delta,
        },
      },
    });
    await second.manager.flushAgentPersistence();

    const restored = second.manager.listAgentTimelineItems("session-1", 10)[0];
    assert.equal(restored?.lastSequence, 2);
    assert.equal(restored?.contentRefs?.text?.totalBytes, Buffer.byteLength(initialText + delta, "utf8"));
    const content = await second.manager.readAgentContent(
      "session-1",
      restored!.contentRefs!.text!.contentRef,
      0,
      256 * 1024,
    );
    assert.equal(content.text, initialText + delta);
    assert.equal(content.omittedBytes, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("超出投影窗口的旧条目继续追加时从磁盘定位恢复，不改变首次顺序", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-agent-old-item-"));
  try {
    const runtime = createManager(root);
    for (let n = 1; n <= 500; n++) {
      runtime.emit({ type: "agent-runtime", sessionId: "session-1", event: {
        type: "timeline", eventId: `e-${n}`, sessionId: "session-1", turnId: "turn-1", occurredAt: "2026-09-07T00:00:00Z",
        mutation: { operation: "create", itemId: `m-${n}`, item: {
          itemId: `m-${n}`, sessionId: "session-1", turnId: "turn-1", kind: "reasoning",
          text: `正文-${n}`, status: "streaming", createdAt: "2026-09-07T00:00:00Z", updatedAt: "2026-09-07T00:00:00Z",
        } },
      } });
    }
    await runtime.manager.flushAgentPersistence();
    assert.equal(runtime.manager.listRecentSessionEvents("session-1", 2000)
      .filter((entry) => entry.message.type === "session-timeline").length, 0);
    runtime.emit({ type: "agent-runtime", sessionId: "session-1", event: {
      type: "timeline", eventId: "old-append", sessionId: "session-1", turnId: "turn-1", occurredAt: "2026-09-07T00:00:01Z",
      mutation: { operation: "append", itemId: "m-1", field: "text", delta: "-继续" },
    } });
    await runtime.manager.flushAgentPersistence();
    const first = runtime.manager.listAgentTimelineItems("session-1", 1, 2)[0];
    assert.equal(first?.firstSequence, 1);
    assert.equal(first?.lastSequence, 501);
    assert.equal(first?.text, "正文-1-继续");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
