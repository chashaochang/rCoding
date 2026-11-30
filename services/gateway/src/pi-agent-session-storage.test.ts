import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, symlink, truncate } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PiAgentSessionStorage, piSessionId } from "./pi-agent-session-storage.js";
import type { PiAgentSdkModule } from "./pi-agent-sdk-installer.js";

test("Pi 存储校验绑定、旧 ID、目录穿越、符号链接及 32MiB 上限", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-storage-"));
  try {
    const store = new PiAgentSessionStorage(root);
    const id = "../../external";
    const providerSessionId = piSessionId(id);
    let file = "";
    const sdk = { SessionManager: {
      create: (_cwd: string, dir: string) => ({ getSessionFile: () => { file = path.join(dir, "session.jsonl"); return file; } }),
      open: () => ({ restored: true }),
    } } as unknown as PiAgentSdkModule;
    await store.open(sdk, id, undefined, "provider", root);
    assert.equal(await store.locate(id, providerSessionId, "provider", root), undefined);
    const header = JSON.stringify({ type: "session", version: 3, id: "synthetic", cwd: root }) + "\n";
    const message = JSON.stringify({ type: "message", id: "m1", parentId: null, message: { role: "user", content: "synthetic" } }) + "\n";
    for (const invalid of ["", header, header + "{broken", header + message + "{broken",
      header + message + message, header + message.replace('"parentId":null', '"parentId":"missing"')]) {
      await writeFile(file, invalid);
      assert.equal(await store.locate(id, providerSessionId, "provider", root), undefined);
    }
    await writeFile(file, header + message);
    assert.deepEqual(await store.open(sdk, id, providerSessionId, "provider", root), { restored: true });
    assert.equal(await store.locate(id, "old-random-id", "provider", root), undefined);
    assert.equal(await store.locate(id, providerSessionId, "other", root), undefined);
    assert.equal(await store.locate(id, providerSessionId, "provider", path.join(root, "other")), undefined);
    await assert.rejects(store.open(sdk, id, "old-random-id", "provider", root), /session_unavailable/);
    await truncate(file, 32 * 1024 * 1024 + 1);
    assert.equal(await store.locate(id, providerSessionId, "provider", root), undefined);
    await rm(file);
    const outside = path.join(root, "outside.jsonl");
    await writeFile(outside, "{}"); await symlink(outside, file);
    assert.equal(await store.locate(id, providerSessionId, "provider", root), undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
});
