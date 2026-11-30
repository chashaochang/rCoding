import assert from "node:assert/strict";
import test from "node:test";
import {
  createSessionAgentPresetController,
  isDeepSeekHarnessSessionProvider,
} from "./console-assets/console-session-agent-preset.js";

class FakeClassList {
  private readonly values = new Set<string>();

  toggle(value: string, force: boolean) {
    if (force) this.values.add(value);
    else this.values.delete(value);
  }

  contains(value: string) {
    return this.values.has(value);
  }
}

class FakeElement {
  classList = new FakeClassList();
  children: FakeElement[] = [];
  dataset: Record<string, string> = {};
  value = "";
  textContent = "";
  title = "";
  disabled = false;
  selected = false;

  replaceChildren(...children: FakeElement[]) {
    this.children = children;
  }

  append(...children: FakeElement[]) {
    this.children.push(...children);
  }
}

function createElements() {
  return {
    field: new FakeElement(),
    select: new FakeElement(),
    hint: new FakeElement(),
  };
}

function harnessProvider(id = "harness-id") {
  return {
    provider: "deepseek-harness",
    providerConfigId: id,
  };
}

test("Console 仅为 DeepSeek Harness 研发会话展示 Agent 模式", () => {
  assert.equal(isDeepSeekHarnessSessionProvider(harnessProvider()), true);
  assert.equal(isDeepSeekHarnessSessionProvider({ provider: "codex" }), false);

  let provider = { provider: "codex", providerConfigId: "codex-id" };
  let development = true;
  const elements = createElements();
  const controller = createSessionAgentPresetController({
    elements,
    getSelectedProvider: () => provider,
    isDevelopmentSession: () => development,
    requestJson: async () => ({ presets: [] }),
    documentRef: { createElement: () => new FakeElement() },
  });

  controller.render();
  assert.equal(elements.field.classList.contains("hidden"), true);

  provider = harnessProvider();
  controller.render();
  assert.equal(elements.field.classList.contains("hidden"), false);

  development = false;
  controller.render();
  assert.equal(elements.field.classList.contains("hidden"), true);
});

test("Console 加载系统和用户 Preset 并默认选中 Harness 默认项", async () => {
  const elements = createElements();
  let requestPath = "";
  const controller = createSessionAgentPresetController({
    elements,
    getSelectedProvider: () => harnessProvider(),
    isDevelopmentSession: () => true,
    requestJson: async (path: string) => {
      requestPath = path;
      return {
        presets: [
          {
            id: "standard",
            name: "标准模式",
            description: "适合通用任务",
            trust: "system",
            isDefault: true,
          },
          {
            id: "cordis",
            name: "创造模式",
            description: "创建自定义 Agent",
            trust: "system",
            isDefault: false,
          },
          {
            id: "custom",
            name: "我的模式",
            trust: "user",
            isDefault: false,
          },
          {
            id: "broken",
            name: "损坏模式",
            trust: "user",
            isDefault: false,
            broken: "缺少入口文件",
          },
        ],
        authorable: true,
      };
    },
    documentRef: { createElement: () => new FakeElement() },
  });

  const loading = controller.load();
  assert.equal(controller.isLoading(), true);
  assert.equal(elements.select.disabled, true);
  await loading;

  assert.equal(requestPath, "/providers/harness-id/agent-presets");
  assert.equal(controller.isLoading(), false);
  assert.equal(elements.select.disabled, false);
  assert.equal(controller.value(), "standard");
  assert.deepEqual(
    elements.select.children.map((option) => ({
      value: option.value,
      label: option.textContent,
      disabled: option.disabled,
      title: option.title,
    })),
    [
      { value: "standard", label: "标准模式", disabled: false, title: "适合通用任务" },
      { value: "cordis", label: "创造模式", disabled: false, title: "创建自定义 Agent" },
      { value: "custom", label: "我的模式", disabled: false, title: "" },
      { value: "broken", label: "损坏模式（不可用）", disabled: true, title: "缺少入口文件" },
    ],
  );
  assert.equal(elements.hint.textContent, "适合通用任务");
});

test("Console Preset 加载失败时回退为 DSH 默认模式且允许创建", async () => {
  const elements = createElements();
  const controller = createSessionAgentPresetController({
    elements,
    getSelectedProvider: () => harnessProvider(),
    isDevelopmentSession: () => true,
    requestJson: async () => {
      throw new Error("network failed");
    },
    documentRef: { createElement: () => new FakeElement() },
  });

  await controller.load();

  assert.equal(controller.isLoading(), false);
  assert.equal(elements.select.disabled, false);
  assert.equal(controller.value(), "");
  assert.deepEqual(
    elements.select.children.map((option) => ({
      value: option.value,
      label: option.textContent,
    })),
    [{ value: "", label: "DSH 默认模式" }],
  );
  assert.equal(
    elements.hint.textContent,
    "暂时无法加载 Agent 模式，将使用 DSH 默认模式。",
  );
});

test("Console 快速切换 Provider 时忽略旧 Preset 请求结果", async () => {
  const elements = createElements();
  let provider = harnessProvider("harness-a");
  const pending = new Map<string, (value: unknown) => void>();
  const controller = createSessionAgentPresetController({
    elements,
    getSelectedProvider: () => provider,
    isDevelopmentSession: () => true,
    requestJson: (path: string) => new Promise((resolve) => {
      pending.set(path, resolve);
    }),
    documentRef: { createElement: () => new FakeElement() },
  });

  const first = controller.load();
  provider = harnessProvider("harness-b");
  const second = controller.load();
  pending.get("/providers/harness-b/agent-presets")?.({
    presets: [{ id: "b", name: "模式 B", isDefault: true }],
  });
  await second;
  pending.get("/providers/harness-a/agent-presets")?.({
    presets: [{ id: "a", name: "模式 A", isDefault: true }],
  });
  await first;

  assert.equal(controller.value(), "b");
  assert.deepEqual(
    elements.select.children.map((option) => option.textContent),
    ["模式 B"],
  );
});
