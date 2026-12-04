import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadGatewayEnvFile } from "./gateway-env.js";

test("Gateway 加载 env 后记录真实配置文件路径", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "rcoding-gateway-env-"));
  const envPath = path.join(directory, "gateway.env");
  const targetEnv: NodeJS.ProcessEnv = {
    GATEWAY_PORT: "8787",
  };
  try {
    await writeFile(envPath, [
      "GATEWAY_PORT=9999",
      "GATEWAY_NAME=test-gateway",
      "",
    ].join("\n"), "utf8");

    await loadGatewayEnvFile(envPath, targetEnv);

    assert.equal(targetEnv.GATEWAY_PORT, "8787");
    assert.equal(targetEnv.GATEWAY_NAME, "test-gateway");
    assert.equal(targetEnv.RCODING_GATEWAY_ENV, envPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
