import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeAgentRuntimeValue,
  truncateUtf8Text,
} from "./agent-runtime-sanitize.js";

test("UTF-8 截断不切断中文或 emoji", () => {
  assert.deepEqual(truncateUtf8Text("甲乙🙂丙", 7), {
    text: "甲乙",
    totalBytes: 13,
    retainedBytes: 6,
    omittedBytes: 7,
    truncated: true,
  });
  assert.deepEqual(truncateUtf8Text("甲乙", 6), {
    text: "甲乙",
    totalBytes: 6,
    retainedBytes: 6,
    omittedBytes: 0,
    truncated: false,
  });
});

test("结构化值递归隐藏密钥并处理循环引用", () => {
  const source: Record<string, unknown> = {
    command: "npm test",
    apiKey: "secret-api-key",
    nested: {
      Authorization: "Bearer secret",
      cookie: "session=secret",
      visible: "ok",
    },
  };
  source.circular = source;

  assert.deepEqual(sanitizeAgentRuntimeValue(source), {
    command: "npm test",
    apiKey: "[已隐藏]",
    nested: {
      Authorization: "[已隐藏]",
      cookie: "[已隐藏]",
      visible: "ok",
    },
    circular: "[循环引用]",
  });
});

test("结构化值限制字符串、数组、字段数量和深度", () => {
  const sanitized = sanitizeAgentRuntimeValue(
    {
      text: "甲乙丙丁",
      list: [1, 2, 3, 4],
      nested: { child: { value: "too deep" } },
      a: 1,
      b: 2,
      c: 3,
    },
    {
      maxStringBytes: 6,
      maxArrayItems: 2,
      maxObjectFields: 4,
      maxDepth: 2,
    },
  ) as Record<string, unknown>;

  assert.deepEqual(sanitized.text, "甲乙\n[已省略 6 字节]");
  assert.deepEqual(sanitized.list, [1, 2, "[已省略 2 项]"]);
  assert.deepEqual(sanitized.nested, { child: "[已达到结构深度上限]" });
  assert.equal(sanitized.__truncatedFields, "已省略 2 个字段");
});

