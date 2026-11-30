import { createPiSessionBranch } from './pi-agent-session-branch.js';
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { validatePiHistory } from "./pi-agent-history-validation.js";
import type { PiAgentSdkModule } from "./pi-agent-sdk-installer.js";

const MAX_SESSION_BYTES = 32 * 1024 * 1024;
const PREFIX = "pi-v1:";
export function piSessionId(sessionId: string): string {
  return PREFIX + createHash("sha256").update(sessionId).digest("hex");
}

/** 固定目录与绑定摘要由 Gateway 生成，绝不把外部 sessionId 当文件路径使用。 */
export class PiAgentSessionStorage {
  constructor(private readonly root: string) {}
  private directory(sessionId: string): string {
    return path.join(this.root, piSessionId(sessionId).slice(PREFIX.length));
  }
  private binding(providerId: string, cwd: string): string {
    return createHash("sha256").update(`${providerId}\0${path.resolve(cwd)}`).digest("hex");
  }
  async locate(sessionId: string, providerSessionId: string | undefined, providerId: string, cwd: string): Promise<string | undefined> {
    if (providerSessionId !== piSessionId(sessionId)) return undefined;
    try {
      const dir = this.directory(sessionId);
      if (!(await lstat(dir)).isDirectory() || (await lstat(dir)).isSymbolicLink()) return undefined;
      const indexPath = path.join(dir, "binding.json");
      const indexInfo = await lstat(indexPath);
      if (!indexInfo.isFile() || indexInfo.isSymbolicLink() || indexInfo.size > 4096) return undefined;
      const index = JSON.parse(await readFile(indexPath, "utf8"));
      if (index.binding !== this.binding(providerId, cwd) || typeof index.file !== "string"
        || !/^[\w.-]+\.jsonl$/.test(index.file)) return undefined;
      const file = path.join(dir, index.file);
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size === 0 || info.size > MAX_SESSION_BYTES) return undefined;
      // 检查完整 JSONL；只有头部或含损坏行的文件不能称为可恢复上下文。
      const handle = await open(file, "r");
      try {
        return await validatePiHistory(handle, cwd) ? file : undefined;
      } finally { await handle.close(); }
    } catch { return undefined; }
  }
  async branch(sdk: PiAgentSdkModule, sourceSessionId: string, providerSessionId: string, targetSessionId: string,
    providerId: string, cwd: string, entryId?: string): Promise<{ providerSessionId: string; entryId: string }> {
    if (sourceSessionId === targetSessionId) throw new Error('PI 分支必须创建独立会话');
    const source = await this.locate(sourceSessionId, providerSessionId, providerId, cwd);
    if (!source) throw new Error('pi_agent_session_unavailable');
    const dir = this.directory(targetSessionId);
    const result = await createPiSessionBranch(sdk, source, dir, cwd, entryId, async file => {
      await writeFile(path.join(dir, 'binding.json'), JSON.stringify({ binding: this.binding(providerId, cwd), file: path.basename(file) }),
        { mode: 0o600, flag: 'wx' });
    });
    return { providerSessionId: piSessionId(targetSessionId), entryId: result.entryId };
  }

  async open(sdk: PiAgentSdkModule, sessionId: string, providerSessionId: string | undefined, providerId: string, cwd: string): Promise<unknown> {
    if (!sdk.SessionManager.create || !sdk.SessionManager.open) throw new Error("pi_agent_install_invalid");
    const dir = this.directory(sessionId);
    if (providerSessionId) {
      const file = await this.locate(sessionId, providerSessionId, providerId, cwd);
      if (!file) throw new Error("pi_agent_session_unavailable");
      return sdk.SessionManager.open(file, dir, cwd);
    }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if ((await lstat(dir)).isSymbolicLink()) throw new Error("pi_agent_session_unavailable");
    const manager = sdk.SessionManager.create(cwd, dir);
    const file = manager.getSessionFile();
    if (!file || path.dirname(file) !== dir) throw new Error("pi_agent_session_unavailable");
    await writeFile(path.join(dir, "binding.json"), JSON.stringify({
      binding: this.binding(providerId, cwd), file: path.basename(file),
    }), { mode: 0o600, flag: "wx" });
    return manager;
  }
}
