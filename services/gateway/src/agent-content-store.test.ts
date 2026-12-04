import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentRuntimeEvent, TimelineItem } from "./agent-runtime-event.js";
import {
  AgentContentStore,
  resolveAgentContentObjectPath,
} from "./agent-content-store.js";

function createEvent(text: string, status: "streaming" | "completed" = "streaming"): AgentRuntimeEvent {
  return {
    type: "timeline",
    eventId: `event-${text.length}-${status}`,
    sessionId: "session-1",
    turnId: "turn-1",
    occurredAt: "2026-09-07T00:00:00.000Z",
    mutation: {
      itemId: "message-1",
      operation: "create",
      item: {
        itemId: "message-1",
        sessionId: "session-1",
        turnId: "turn-1",
        kind: "assistant-message",
        text,
        status,
        createdAt: "2026-09-07T00:00:00.000Z",
        updatedAt: "2026-09-07T00:00:00.000Z",
      },
    },
  };
}

function projected(text: string, status: "streaming" | "completed" = "streaming"): TimelineItem {
  return {
    ...(createEvent(text, status).mutation as { operation: "create"; item: TimelineItem }).item,
    firstSequence: 1,
    lastSequence: 1,
  };
}

test("Agent 大内容在内联边界内保持原文，超限后使用 UTF-8 安全引用", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-agent-content-"));
  try {
    const store = new AgentContentStore(root, { inlineBytes: 10, pageBytes: 8 });
    const inline = store.capture(createEvent("甲乙ab"), projected("甲乙ab"));
    assert.equal(inline.text, "甲乙ab");
    assert.equal(inline.contentRefs, undefined);

    const fullText = "甲乙丙丁🙂尾部";
    const externalized = store.capture(createEvent(fullText), projected(fullText));
    assert.ok(externalized.contentRefs?.text);
    assert.doesNotMatch(externalized.text, /�/u);
    assert.ok(Buffer.byteLength(externalized.text, "utf8") <= 10);
    await store.flush("session-1");

    const firstPage = await store.read("session-1", externalized.contentRefs!.text!.contentRef, 0, 8);
    assert.doesNotMatch(firstPage.text, /�/u);
    const all = await store.readAllRetained("session-1", externalized.contentRefs!.text!.contentRef);
    assert.equal(all.text, fullText);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Agent 大内容追加沿用同一引用并保留完整正文", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-agent-append-"));
  try {
    const store = new AgentContentStore(root, { inlineBytes: 8 });
    const initialText = "abcdefghijk";
    const initial = store.capture(createEvent(initialText), projected(initialText));
    const reference = initial.contentRefs?.text;
    assert.ok(reference);

    const delta = "LMNOP";
    const appendEvent: AgentRuntimeEvent = {
      type: "timeline",
      eventId: "event-append",
      sessionId: "session-1",
      turnId: "turn-1",
      occurredAt: "2026-09-07T00:00:01.000Z",
      mutation: { itemId: "message-1", operation: "append", field: "text", delta },
    };
    const appended = store.capture(appendEvent, {
      ...initial,
      text: `${initial.text}${delta}`,
      lastSequence: 2,
    });
    assert.equal(appended.contentRefs?.text?.contentRef, reference?.contentRef);
    await store.flush("session-1");
    assert.equal(
      (await store.readAllRetained("session-1", reference!.contentRef)).text,
      `${initialText}${delta}`,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Claude 工具输出与 thinking 共用同一套完整内容追加机制", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-agent-tool-output-"));
  try {
    const store = new AgentContentStore(root, { inlineBytes: 12 });
    const initialOutput = "第一段命令输出\n第二段输出";
    const createTool: AgentRuntimeEvent = {
      type: "timeline",
      eventId: "tool-create",
      sessionId: "session-1",
      turnId: "turn-1",
      occurredAt: "2026-09-07T00:00:00.000Z",
      mutation: {
        itemId: "tool-1",
        operation: "create",
        item: {
          itemId: "tool-1",
          sessionId: "session-1",
          turnId: "turn-1",
          kind: "tool-call",
          callId: "call-1",
          name: "Bash",
          status: "running",
          detail: { type: "shell", command: "echo", output: initialOutput },
          createdAt: "2026-09-07T00:00:00.000Z",
          updatedAt: "2026-09-07T00:00:00.000Z",
        },
      },
    };
    const initial = store.capture(createTool, {
      ...createTool.mutation.item,
      firstSequence: 1,
      lastSequence: 1,
    });
    assert.equal(initial.kind, "tool-call");
    if (initial.kind !== "tool-call" || initial.detail.type !== "shell") {
      assert.fail("应生成 shell 工具时间线条目");
    }
    const reference = initial.contentRefs?.["detail.output"];
    assert.equal(initial.detail.outputContent?.contentRef, reference?.contentRef);

    const delta = "\n第三段实时输出";
    const appendTool: AgentRuntimeEvent = {
      type: "timeline",
      eventId: "tool-append",
      sessionId: "session-1",
      turnId: "turn-1",
      occurredAt: "2026-09-07T00:00:01.000Z",
      mutation: {
        itemId: "tool-1",
        operation: "append",
        field: "detail.output",
        delta,
      },
    };
    const appended = store.capture(appendTool, {
      ...initial,
      detail: { ...initial.detail, output: `${initial.detail.output}${delta}` },
      lastSequence: 2,
    });
    await store.flush("session-1");
    assert.equal(
      (await store.readAllRetained("session-1", reference!.contentRef)).text,
      `${initialOutput}${delta}`,
    );
    assert.equal(appended.contentRefs?.["detail.output"]?.contentRef, reference?.contentRef);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Agent 大内容单对象超限后保留前后并明确省略字节", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-agent-retain-"));
  try {
    const store = new AgentContentStore(root, {
      inlineBytes: 8,
      objectMaxBytes: 20,
      objectHeadBytes: 10,
    });
    const fullText = "0123456789abcdefghijKLMNOPQRST";
    const captured = store.capture(createEvent(fullText, "completed"), projected(fullText, "completed"));
    const reference = captured.contentRefs?.text;
    assert.deepEqual(
      reference && {
        totalBytes: reference.totalBytes,
        retainedBytes: reference.retainedBytes,
        omittedBytes: reference.omittedBytes,
      },
      { totalBytes: 30, retainedBytes: 20, omittedBytes: 10 },
    );
    await store.flush("session-1");

    const retained = await store.readAllRetained("session-1", reference!.contentRef);
    assert.equal(retained.text, "0123456789KLMNOPQRST");
    assert.deepEqual(retained.omittedRange, { startByte: 10, endByte: 20 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Agent 大内容按会话字节和对象数压缩最旧的已完成对象", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-agent-session-limit-"));
  try {
    const store = new AgentContentStore(root, {
      inlineBytes: 4,
      objectMaxBytes: 20,
      objectHeadBytes: 10,
      sessionMaxBytes: 30,
      sessionMaxObjects: 2,
      compressedObjectBytes: 8,
    });
    for (let index = 1; index <= 3; index += 1) {
      const text = String(index).repeat(20);
      const event = createEvent(text, "completed");
      event.eventId = `event-${index}`;
      event.mutation.itemId = `message-${index}`;
      if (event.mutation.operation === "create") {
        event.mutation.item.itemId = `message-${index}`;
      }
      store.capture(event, {
        ...projected(text, "completed"),
        itemId: `message-${index}`,
        firstSequence: index,
        lastSequence: index,
      });
    }
    await store.flush("session-1");

    const stats = store.stats("session-1");
    assert.ok(stats.retainedBytes <= 30);
    assert.ok(stats.fullObjectCount <= 2);
    assert.ok(stats.compressedObjectCount >= 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Agent 大内容路径只使用哈希，不接受会话和字段穿越", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-agent-path-"));
  try {
    const resolved = resolveAgentContentObjectPath(root, "../session", "../../item", "detail.output");
    const relative = path.relative(root, resolved);
    assert.ok(relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.doesNotMatch(relative, /\.\.|detail\.output|[\\/]item[\\/]/u);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
