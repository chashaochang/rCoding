import test from "node:test";
import assert from "node:assert/strict";
import { redactMemorySecrets, validateMemoryEntry } from "./gateway-memory-validation.js";

test("常见凭据句式、命令和连接串在持久化与外发前去除秘密", () => {
  for (const text of ["NAS 密码 synthetic-pass-123", "服务器 sshpass -p synthetic-pass-123 ssh builder@example.invalid",
    "postgres://user:synthetic-pass-123@db.invalid/db", "redis://user:synthetic-pass-123@db.invalid",
    "password=synthetic-pass-123", "令牌是synthetic-pass-123", "Bearer synthetic-pass-123"]) {
    const redacted = redactMemorySecrets(text);
    assert.doesNotMatch(redacted, /synthetic-pass-123/, text);
    assert.equal(redactMemorySecrets(redacted), redacted);
    assert.throws(() => validateMemoryEntry({ kind: "resource", scope: "personal", subject: "服务器", text, aliases: [] }), /密码|令牌|密钥/);
  }
});

test("记忆可保留凭据位置与变量名，不能误当成密码正文", () => {
  for (const text of ["密码见 AGENTS.local.env 的 BUILD_PASSWORD", "令牌在本地文件中", "凭据引用：BUILD_TOKEN",
    "构建用户名 builder，目录 /synthetic/build，密码存放于受保护文件"]) {
    assert.equal(redactMemorySecrets(text), text);
  }
});
