import assert from "node:assert/strict";
import test from "node:test";
import {
  CodexRuntimeCapabilityService,
  namedPermissionsSupported,
  parseCodexVersion,
} from "./codex-runtime-capabilities.js";

test("0.147.0 及以上支持日常助手命名权限", () => {
  assert.equal(namedPermissionsSupported("codex-cli 0.147.0"), true);
  assert.equal(namedPermissionsSupported("codex-cli 0.147.1"), true);
  assert.equal(namedPermissionsSupported("codex-cli 1.0.0"), true);
  assert.equal(namedPermissionsSupported("codex-cli 0.146.9"), false);
  assert.equal(namedPermissionsSupported("unknown"), false);
  assert.equal(parseCodexVersion("codex-cli 0.147.0"), "0.147.0");
});

test("Codex 版本探测只执行一次且使用 bundled 参数前缀", async () => {
  let invocationCount = 0;
  const service = new CodexRuntimeCapabilityService(
    {
      codexCommand: process.execPath,
      codexCommandArgs: ["/gateway/node_modules/@openai/codex/bin/codex.js"],
      codexCommandDisplay: "bundled @openai/codex",
    },
    {
      runVersionCommand: async (executable, args, timeoutMs) => {
        invocationCount += 1;
        assert.equal(executable, process.execPath);
        assert.deepEqual(args, [
          "/gateway/node_modules/@openai/codex/bin/codex.js",
          "--version",
        ]);
        assert.equal(timeoutMs, 2_000);
        return { stdout: "codex-cli 0.147.0", stderr: "" };
      },
    },
  );

  assert.deepEqual(await service.getAssistantSessionCapability(), {
    supported: true,
    reason: null,
    codexVersion: "0.147.0",
  });
  await service.getAssistantSessionCapability();
  assert.equal(invocationCount, 1);
});

test("无法识别版本时失败关闭", async () => {
  const service = new CodexRuntimeCapabilityService(
    {
      codexCommand: "codex",
      codexCommandArgs: [],
      codexCommandDisplay: "codex",
    },
    {
      runVersionCommand: async () => ({ stdout: "unknown", stderr: "" }),
    },
  );

  assert.deepEqual(await service.getAssistantSessionCapability(), {
    supported: false,
    reason: "codex_version_unknown",
  });
});
