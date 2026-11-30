import assert from "node:assert/strict";
import { test } from "node:test";
import {
  handleExtensionCenterRoute,
  matchExtensionCenterRoute,
} from "./extension-center-route.js";
import {
  ExtensionCenterNotFoundError,
  ExtensionCenterUnavailableError,
  ExtensionCenterValidationError,
} from "./extension-center-service.js";

test("matchExtensionCenterRoute 识别来源和分类列表", () => {
  assert.deepEqual(matchExtensionCenterRoute("GET", "/extensions/sources"), {
    kind: "sources-list",
  });
  assert.deepEqual(
    matchExtensionCenterRoute(
      "GET",
      "/extensions/sources/deepseek-harness%3Aprovider-1/agent-presets",
    ),
    {
      kind: "category-list",
      sourceId: "deepseek-harness:provider-1",
      category: "agent-presets",
    },
  );
});

test("matchExtensionCenterRoute 拒绝无效方法、分类和路径", () => {
  assert.equal(
    matchExtensionCenterRoute("POST", "/extensions/sources"),
    undefined,
  );
  assert.equal(
    matchExtensionCenterRoute("GET", "/extensions/sources/codex%3Agateway/unknown"),
    undefined,
  );
  assert.equal(
    matchExtensionCenterRoute("GET", "/extensions/sources/codex%3Agateway"),
    undefined,
  );
  assert.equal(
    matchExtensionCenterRoute("GET", "/extensions/sources/%E0%A4%A/skills"),
    undefined,
  );
});

test("handleExtensionCenterRoute 返回来源和分类列表", async () => {
  const calls: string[] = [];
  const service = {
    listSources: async () => [{ sourceId: "codex:gateway" }],
    listCategory: async (sourceId: string, category: string, query: unknown) => {
      calls.push(`${sourceId}:${category}:${JSON.stringify(query)}`);
      return {
        sourceId,
        category,
        mode: "read",
        items: [{ id: "safe-item" }],
        truncated: false,
        errors: [],
      };
    },
  };

  assert.deepEqual(await handleExtensionCenterRoute({
    method: "GET",
    pathname: "/extensions/sources",
    searchParams: new URLSearchParams(),
    service,
    isWorkspaceAllowed: () => true,
  }), {
    statusCode: 200,
    body: { sources: [{ sourceId: "codex:gateway" }] },
  });
  assert.deepEqual(await handleExtensionCenterRoute({
    method: "GET",
    pathname: "/extensions/sources/deepseek-harness%3Adsh-1/plugins",
    searchParams: new URLSearchParams("cwd=%2Fdata%2Fproject&refresh=true"),
    service,
    isWorkspaceAllowed: (cwd) => cwd === "/data/project",
  }), {
    statusCode: 200,
    body: {
      sourceId: "deepseek-harness:dsh-1",
      category: "plugins",
      mode: "read",
      items: [{ id: "safe-item" }],
      truncated: false,
      errors: [],
    },
  });
  assert.deepEqual(calls, [
    'deepseek-harness:dsh-1:plugins:{"cwd":"/data/project","refresh":true}',
  ]);
});

test("handleExtensionCenterRoute 固定映射工作区、来源和运行时错误", async () => {
  const createInput = (
    error: Error,
    cwd = "/data/project",
    isWorkspaceAllowed = () => true,
  ) => ({
    method: "GET",
    pathname: "/extensions/sources/codex%3Agateway/skills",
    searchParams: new URLSearchParams(cwd ? `cwd=${encodeURIComponent(cwd)}` : ""),
    service: {
      listSources: async () => [],
      listCategory: async () => {
        throw error;
      },
    },
    isWorkspaceAllowed,
  });

  assert.deepEqual(await handleExtensionCenterRoute(createInput(
    new Error("不应执行"),
    "/outside",
    () => false,
  )), {
    statusCode: 400,
    body: {
      error: "invalid_workspace_path",
      message: "工作目录不在允许访问范围内",
    },
  });
  assert.equal((await handleExtensionCenterRoute(createInput(
    new ExtensionCenterValidationError("需要工作区"),
    "",
  )))?.statusCode, 400);
  assert.equal((await handleExtensionCenterRoute(createInput(
    new ExtensionCenterNotFoundError("来源不存在"),
  )))?.statusCode, 404);
  assert.equal((await handleExtensionCenterRoute(createInput(
    new ExtensionCenterUnavailableError("运行时不可用"),
  )))?.statusCode, 503);
});
