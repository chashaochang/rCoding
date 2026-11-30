import assert from "node:assert/strict";
import test from "node:test";
import {
  importSourceStateCopy,
  normalizeImportSourceStatuses,
} from "./console-assets/console-import-panel.js";

test("Console 导入来源状态过滤未知 Provider、重复项和异常状态", () => {
  assert.deepEqual(normalizeImportSourceStatuses({
    sources: [
      {
        provider: "codex",
        enabled: true,
        supported: true,
        status: "available",
        itemCount: 7,
      },
      {
        provider: "codex",
        enabled: true,
        supported: true,
        status: "empty",
        itemCount: 0,
      },
      {
        provider: "deepseek-harness",
        enabled: true,
        supported: false,
        status: "unsupported",
        itemCount: 99,
      },
      {
        provider: "pi-agent",
        enabled: true,
        supported: true,
        status: "future-status",
        itemCount: 3,
      },
      { provider: "future-agent", status: "available", itemCount: 1 },
    ],
  }), [
    {
      provider: "codex",
      enabled: true,
      supported: true,
      status: "available",
      itemCount: 7,
    },
    {
      provider: "deepseek-harness",
      enabled: true,
      supported: false,
      status: "unsupported",
      itemCount: 0,
    },
    {
      provider: "pi-agent",
      enabled: false,
      supported: false,
      status: "disabled",
      itemCount: 0,
    },
  ]);
});

test("Console 导入来源状态提供用户可理解的固定文案", () => {
  assert.deepEqual(importSourceStateCopy({ status: "available" }), {
    statusKey: "{count} 个可导入会话",
    detailKey: "可以选择并导入此运行时的历史会话。",
    tone: "ok",
  });
  assert.deepEqual(importSourceStateCopy({ status: "unsupported" }), {
    statusKey: "暂不支持导入",
    detailKey: "当前不支持导入此运行时的外部历史会话。",
    tone: "attention",
  });
  assert.deepEqual(importSourceStateCopy({ status: "future-status" }), {
    statusKey: "未启用",
    detailKey: "请先在模型管理中启用此 Provider。",
    tone: "muted",
  });
});
