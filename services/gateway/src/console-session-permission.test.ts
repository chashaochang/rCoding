import assert from "node:assert/strict";
import test from "node:test";
import {
  SESSION_PERMISSION_OPTIONS,
  createConsoleSessionPermissionController,
  normalizeSessionPermissionMode,
  sessionPermissionLabel,
  sessionPermissionOptions,
} from "./console-assets/console-session-permission.js";

class FakeClassList {
  private readonly values = new Set<string>();

  add(value: string) {
    this.values.add(value);
  }

  toggle(value: string, force: boolean) {
    if (force) {
      this.values.add(value);
    } else {
      this.values.delete(value);
    }
  }

  contains(value: string) {
    return this.values.has(value);
  }
}

class FakeElement extends EventTarget {
  classList = new FakeClassList();
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];
  textContent = "";
  className = "";
  type = "";
  title = "";
  disabled = false;
  focused = false;

  private readonly attributes = new Map<string, string>();

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  contains(target: EventTarget | null) {
    return target === this || this.children.some((child) => child.contains(target));
  }

  replaceChildren(...children: FakeElement[]) {
    this.children = children;
  }

  append(...children: FakeElement[]) {
    this.children.push(...children);
  }

  querySelector(selector: string) {
    if (selector === '[aria-checked="true"]') {
      return this.children.find(
        (child) => child.getAttribute("aria-checked") === "true",
      ) ?? null;
    }
    return null;
  }

  focus() {
    this.focused = true;
  }
}

test("新建权限弹层仅保存草稿，不请求或修改已有会话", () => {
  const button = new FakeElement();
  const label = new FakeElement();
  const popover = new FakeElement();
  const options = new FakeElement();
  const state = { sessionPermissionOpen: false, sessionPermissionSaving: false };
  let session = { id: "draft", provider: "codex", permissionMode: "ask" };
  const saved: string[] = [];
  const controller = createConsoleSessionPermissionController({
    state, elements: { button, label, popover, options },
    getSelectedSession: () => session,
    saveDraft: ({ permissionMode }: { permissionMode: string }) => {
      saved.push(permissionMode);
      session = { ...session, permissionMode };
    },
    requestJson: () => assert.fail("草稿不得调用会话配置接口"),
    upsertSession: () => assert.fail("草稿不得改已有会话"),
    documentRef: { createElement: () => new FakeElement() },
  });
  controller.toggle();
  assert.deepEqual(saved, []);
  options.children.find((item) => item.dataset.permissionMode === "full")!.dispatchEvent(new Event("click"));
  assert.deepEqual(saved, ["full"]);
  assert.equal(state.sessionPermissionOpen, false);
  assert.equal(button.focused, true);
  controller.toggle();
  controller.handleEscape({ key: "Escape" });
  assert.deepEqual(saved, ["full"]);
});

test("Console 权限模式保持三档固定顺序与兼容默认值", () => {
  const codex = { provider: "codex" };
  assert.deepEqual(
    SESSION_PERMISSION_OPTIONS.map((item) => item.value),
    ["ask", "auto", "full"],
  );
  assert.equal(normalizeSessionPermissionMode("auto", codex), "auto");
  assert.equal(normalizeSessionPermissionMode("legacy", codex), "ask");
  assert.equal(normalizeSessionPermissionMode(undefined, codex), "ask");
  assert.equal(sessionPermissionLabel("full", codex), "完全访问");
  assert.equal(sessionPermissionLabel(undefined, codex), "请求批准");
});

test("Console DeepSeek Harness 权限只保留请求批准和完全访问", () => {
  const harness = { provider: "deepseek-harness", permissionMode: "auto" };
  assert.deepEqual(
    sessionPermissionOptions(harness).map((item) => item.value),
    ["ask", "full"],
  );
  assert.equal(normalizeSessionPermissionMode("auto", harness), "ask");
  assert.equal(sessionPermissionLabel("auto", harness), "请求批准");
  assert.deepEqual(
    sessionPermissionOptions({ provider: "codex" }).map((item) => item.value),
    ["ask", "auto", "full"],
  );
});

test("Console PI Agent 和 Claude Code 不提供会话权限", () => {
  assert.deepEqual(sessionPermissionOptions({ provider: "pi-agent" }), []);
  assert.deepEqual(sessionPermissionOptions({ provider: "claude-code" }), []);
});

test("Console 权限按钮按当前模式更新状态类和文案", () => {
  const button = new FakeElement();
  const label = new FakeElement();
  const popover = new FakeElement();
  const options = new FakeElement();
  let session = { id: "session-1", provider: "codex", permissionMode: "ask" };
  const controller = createConsoleSessionPermissionController({
    state: {
      sessionPermissionOpen: false,
      sessionPermissionSaving: false,
    },
    elements: { button, label, popover, options },
    getSelectedSession: () => session,
    requestJson: async () => ({ session }),
    upsertSession: () => {},
    notify: () => {},
    renderShell: () => {},
    documentRef: {
      createElement: () => new FakeElement(),
    },
  });

  controller.render();
  assert.equal(label.textContent, "请求批准");
  assert.equal(button.classList.contains("is-ask"), true);

  session = { ...session, permissionMode: "auto" };
  controller.render();
  assert.equal(label.textContent, "帮我批准");
  assert.equal(button.classList.contains("is-auto"), true);
  assert.equal(button.classList.contains("is-ask"), false);

  session = { ...session, permissionMode: "full" };
  controller.render();
  assert.equal(label.textContent, "完全访问");
  assert.equal(button.classList.contains("is-full"), true);
  assert.equal(button.classList.contains("is-auto"), false);
  assert.equal(button.getAttribute("aria-label"), "权限模式：完全访问");
});

test("Console DeepSeek Harness 历史 auto 显示 ask 并可重新保存", async () => {
  const button = new FakeElement();
  const label = new FakeElement();
  const popover = new FakeElement();
  const options = new FakeElement();
  const state = {
    sessionPermissionOpen: false,
    sessionPermissionSaving: false,
  };
  const session = {
    id: "session-dsh",
    provider: "deepseek-harness",
    permissionMode: "auto",
  };
  let savedMode = "";
  const controller = createConsoleSessionPermissionController({
    state,
    elements: { button, label, popover, options },
    getSelectedSession: () => session,
    requestJson: async (_path: string, init: { body: string }) => {
      savedMode = JSON.parse(init.body).permissionMode;
      return { session: { ...session, permissionMode: savedMode } };
    },
    upsertSession: () => {},
    notify: () => {},
    renderShell: () => {},
    documentRef: {
      createElement: () => new FakeElement(),
    },
  });

  controller.render();
  assert.equal(label.textContent, "请求批准");
  assert.equal(button.classList.contains("is-ask"), true);

  controller.toggle();
  assert.deepEqual(
    options.children.map((child) => child.dataset.permissionMode),
    ["ask", "full"],
  );
  options.children[0]?.dispatchEvent(new Event("click"));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(savedMode, "ask");
});

test("Console 权限保存提交完整运行配置并提示下一轮生效", async () => {
  const button = new FakeElement();
  const label = new FakeElement();
  const popover = new FakeElement();
  const options = new FakeElement();
  const state = {
    sessionPermissionOpen: false,
    sessionPermissionSaving: false,
  };
  const session = {
    id: "session-1",
    provider: "codex",
    modelOverride: "gpt-5.6-sol",
    reasoningEffort: "high",
    serviceTier: "fast",
    permissionMode: "ask",
    activeTurnId: "turn-1",
  };
  let capturedRequest: { path: string; body: Record<string, unknown> } | undefined;
  let savedSession: Record<string, unknown> | undefined;
  let notice = "";
  let renderCount = 0;
  const controller = createConsoleSessionPermissionController({
    state,
    elements: { button, label, popover, options },
    getSelectedSession: () => session,
    requestJson: async (path: string, init: { body: string }) => {
      capturedRequest = { path, body: JSON.parse(init.body) };
      return { session: { ...session, permissionMode: "auto" } };
    },
    upsertSession: (value: Record<string, unknown>) => {
      savedSession = value;
    },
    notify: (message: string) => {
      notice = message;
    },
    renderShell: () => {
      renderCount += 1;
    },
    documentRef: {
      createElement: () => new FakeElement(),
    },
  });

  controller.render(session);
  controller.toggle();
  const autoOption = options.children.find(
    (child) => child.dataset.permissionMode === "auto",
  );
  assert.ok(autoOption);
  autoOption.dispatchEvent(new Event("click"));
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.deepEqual(capturedRequest, {
    path: "/sessions/session-1/runtime-config",
    body: {
      model: "gpt-5.6-sol",
      reasoningEffort: "high",
      serviceTier: "fast",
      permissionMode: "auto",
    },
  });
  assert.equal(savedSession?.permissionMode, "auto");
  assert.equal(notice, "权限已保存，将在下一轮任务生效。");
  assert.equal(renderCount, 1);
});

test("Console 不把未确认的权限回包提示为成功", async () => {
  const button = new FakeElement();
  const label = new FakeElement();
  const popover = new FakeElement();
  const options = new FakeElement();
  const state = {
    sessionPermissionOpen: false,
    sessionPermissionSaving: false,
  };
  const session = {
    id: "session-1",
    provider: "codex",
    modelOverride: "gpt-5.6-sol",
    reasoningEffort: "high",
    serviceTier: "fast",
    permissionMode: "ask",
  };
  let savedSession: Record<string, unknown> | undefined;
  let notice = "";
  let noticeTone = "";
  const controller = createConsoleSessionPermissionController({
    state,
    elements: { button, label, popover, options },
    getSelectedSession: () => session,
    requestJson: async () => ({
      session: {
        ...session,
        permissionMode: undefined,
      },
    }),
    upsertSession: (value: Record<string, unknown>) => {
      savedSession = value;
    },
    notify: (message: string, tone = "") => {
      notice = message;
      noticeTone = tone;
    },
    renderShell: () => {},
    documentRef: {
      createElement: () => new FakeElement(),
    },
  });

  controller.toggle();
  const autoOption = options.children.find(
    (child) => child.dataset.permissionMode === "auto",
  );
  assert.ok(autoOption);
  autoOption.dispatchEvent(new Event("click"));
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(savedSession, undefined);
  assert.equal(notice, "Gateway 未确认权限更新，请升级或重启 Gateway 后重试");
  assert.equal(noticeTone, "risk");
});

test("Console 在 Claude Code 会话隐藏权限入口", () => {
  const button = new FakeElement();
  const label = new FakeElement();
  const popover = new FakeElement();
  const options = new FakeElement();
  const controller = createConsoleSessionPermissionController({
    state: {
      sessionPermissionOpen: true,
      sessionPermissionSaving: false,
    },
    elements: { button, label, popover, options },
    getSelectedSession: () => ({ id: "claude-1", provider: "claude-code" }),
    requestJson: async () => ({ session: null }),
    upsertSession: () => {},
    notify: () => {},
    renderShell: () => {},
    documentRef: {
      createElement: () => new FakeElement(),
    },
  });

  controller.render();

  assert.equal(button.disabled, true);
  assert.equal(button.classList.contains("hidden"), true);
  assert.equal(label.textContent, "权限");
  assert.equal(button.title, "当前 Provider 不支持会话权限设置");
  assert.equal(popover.classList.contains("hidden"), true);
});

test("Console 在 PI Agent 会话隐藏权限入口且不发送保存请求", async () => {
  const button = new FakeElement();
  const label = new FakeElement();
  const popover = new FakeElement();
  const options = new FakeElement();
  let requestCount = 0;
  const controller = createConsoleSessionPermissionController({
    state: {
      sessionPermissionOpen: true,
      sessionPermissionSaving: false,
    },
    elements: { button, label, popover, options },
    getSelectedSession: () => ({ id: "pi-1", provider: "pi-agent" }),
    requestJson: async () => {
      requestCount += 1;
      return { session: null };
    },
    upsertSession: () => {},
    notify: () => {},
    renderShell: () => {},
    documentRef: {
      createElement: () => new FakeElement(),
    },
  });

  controller.render();
  controller.toggle();
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(button.disabled, true);
  assert.equal(button.classList.contains("hidden"), true);
  assert.equal(requestCount, 0);
});

test("Console 在日常助手会话完全隐藏权限入口", () => {
  const button = new FakeElement();
  const label = new FakeElement();
  const popover = new FakeElement();
  const options = new FakeElement();
  const controller = createConsoleSessionPermissionController({
    state: {
      sessionPermissionOpen: true,
      sessionPermissionSaving: false,
    },
    elements: { button, label, popover, options },
    getSelectedSession: () => ({
      id: "assistant-1",
      sessionType: "assistant",
      provider: "codex",
    }),
    requestJson: async () => ({ session: null }),
    upsertSession: () => {},
    notify: () => {},
    renderShell: () => {},
    documentRef: {
      createElement: () => new FakeElement(),
    },
  });

  controller.render();

  assert.equal(button.disabled, true);
  assert.equal(button.classList.contains("hidden"), true);
  assert.equal(popover.classList.contains("hidden"), true);
});
