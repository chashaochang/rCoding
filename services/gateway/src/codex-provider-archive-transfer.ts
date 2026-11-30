import { constants, createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { randomUUID } from "node:crypto";

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;

/** 按已验证归属迁移一份归档；不复制 auth、数据库或整个会话目录。 */
export class CodexProviderArchiveTransfer {
  private readonly inFlight = new Map<string, Promise<void>>();
  constructor(private readonly legacySessionsRoot: string,
    private readonly findArchive: (threadId: string) => Promise<string | undefined>) {}

  async recover(threadId: string, providerId: string, homePath: string): Promise<void> {
    const key = `${providerId}:${threadId}`;
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const task = this.transfer(threadId, homePath);
    this.inFlight.set(key, task);
    try { await task; } finally { if (this.inFlight.get(key) === task) this.inFlight.delete(key); }
  }

  private async transfer(threadId: string, homePath: string): Promise<void> {
    const archive = await this.findArchive(threadId);
    if (!archive) return;
    const actual = await fs.realpath(archive);
    const ownRoot = path.join(await fs.realpath(homePath), "sessions");
    if (actual.startsWith(`${ownRoot}${path.sep}`)) return;
    const legacyRoot = await fs.realpath(this.legacySessionsRoot);
    if (!actual.startsWith(`${legacyRoot}${path.sep}`)) throw new Error("codex_archive_provider_mismatch");
    const before = await fs.stat(actual);
    if (!before.isFile() || before.size > MAX_ARCHIVE_BYTES) throw new Error("codex_archive_migration_size_limit");
    const stream = createReadStream(actual, { start: 0, end: Math.min(before.size, 1024 * 1024) - 1 });
    const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
    let matches = false;
    try {
      for await (const line of lines) {
        try {
          const entry = JSON.parse(line);
          if (entry.type === "session_meta") { matches = entry.payload?.id === threadId; break; }
        } catch { /* 不把截断或无效行当作有效归属。 */ }
      }
    } finally { lines.close(); stream.destroy(); }
    if (!matches) throw new Error("codex_archive_thread_mismatch");
    const destination = path.join(ownRoot, path.relative(legacyRoot, actual));
    await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    if (await fs.stat(destination).then(() => true).catch(() => false)) return;
    const temporary = `${destination}.${randomUUID()}.tmp`;
    try {
      await fs.copyFile(actual, temporary, constants.COPYFILE_EXCL);
      await fs.chmod(temporary, 0o600);
      const after = await fs.stat(actual);
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error("codex_archive_migration_busy");
      await fs.rename(temporary, destination);
    } finally { await fs.unlink(temporary).catch(() => undefined); }
  }
}
