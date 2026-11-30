import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { compileModelReasoningPolicy, type ModelReasoningPolicyIndex,
  type ModelReasoningPolicyDocument } from "./model-reasoning-policy-schema.js";
import { mergeModelReasoningPolicyUpgrade, updateModelReasoningPolicyState,
  validateModelReasoningPolicyState, type ModelReasoningPolicyState } from "./model-reasoning-policy-upgrade.js";
import type { SessionProvider } from "./session.js";

const MAX_STATE_BYTES = 3 * 1024 * 1024;
const digest = (content: string) => createHash("sha256").update(content).digest("hex");
const protocolOptions = [
  { id: "codex", efforts: ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"], customEfforts: false, serviceTiers: ["standard", "fast"] },
  { id: "claude-code", efforts: ["low", "medium", "high", "xhigh", "max"], customEfforts: false, serviceTiers: ["standard"] },
  { id: "pi-agent", efforts: ["low", "medium", "high"], customEfforts: true, serviceTiers: ["standard"] },
  { id: "deepseek-harness", efforts: ["low", "medium", "high"], customEfforts: true, serviceTiers: ["standard"] },
  { id: "antigravity", efforts: ["low", "medium", "high"], customEfforts: true, serviceTiers: ["standard"] },
  // DevEco Code（ACP）thought_level 实测档位为 low/high/max，保留自定义以兼容 CLI 后续扩展。
  { id: "deveco-code", efforts: ["low", "high", "max"], customEfforts: true, serviceTiers: ["standard"] },
];

async function readState(file: string): Promise<{ state: ModelReasoningPolicyState; fingerprint: string } | undefined> {
  const stats = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!stats) return undefined;
  if (stats.isSymbolicLink() || !stats.isFile()) throw new Error("model_reasoning_policy_file_invalid");
  if (stats.size > MAX_STATE_BYTES) throw new Error("model_reasoning_policy_file_too_large");
  const content = await fs.readFile(file, "utf8");
  if (Buffer.byteLength(content) > MAX_STATE_BYTES) throw new Error("model_reasoning_policy_file_too_large");
  return { state: validateModelReasoningPolicyState(JSON.parse(content)), fingerprint: digest(content) };
}

export async function writeModelReasoningPolicyState(file: string, state: ModelReasoningPolicyState): Promise<void> {
  const content = JSON.stringify(state, null, 2);
  if (Buffer.byteLength(content) > MAX_STATE_BYTES) throw new Error("model_reasoning_policy_file_too_large");
  await fs.mkdir(path.dirname(file), { recursive: true });
  const current = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (current?.isSymbolicLink()) throw new Error("model_reasoning_policy_file_invalid");
  const temporary = `${file}.${process.pid}-${randomUUID()}.tmp`;
  try {
    const handle = await fs.open(temporary, "wx", 0o600);
    try { await handle.writeFile(content); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temporary, file);
  } finally {
    await fs.unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
  }
}

export class ModelReasoningPolicyStore implements ModelReasoningPolicyIndex {
  private writing = false;
  private index: ModelReasoningPolicyIndex;
  private constructor(readonly filePath: string, private state: ModelReasoningPolicyState,
    private fingerprint: string, private readonly writeState: typeof writeModelReasoningPolicyState) {
    this.index = compileModelReasoningPolicy(state.policy);
  }

  static async open(options: { filePath: string; builtin: unknown; writeState?: typeof writeModelReasoningPolicyState }) {
    const builtin = compileModelReasoningPolicy(options.builtin).document();
    const previous = await readState(options.filePath);
    const state = previous ? mergeModelReasoningPolicyUpgrade(previous.state, builtin)
      : { policy: builtin, builtinBaseline: builtin, deletedModels: [], maintainedModels: [], maintainedFallback: false };
    const writeState = options.writeState ?? writeModelReasoningPolicyState;
    if (!previous || JSON.stringify(previous.state) !== JSON.stringify(state)) await writeState(options.filePath, state);
    const written = await readState(options.filePath);
    if (!written) throw new Error("model_reasoning_policy_file_invalid");
    return new ModelReasoningPolicyStore(options.filePath, state, written.fingerprint, writeState);
  }

  document(): ModelReasoningPolicyDocument { return this.index.document(); }
  revision(protocol?: SessionProvider): string { return this.index.revision(protocol); }
  resolve(protocol: SessionProvider, model: string, providerConfigId?: string) { return this.index.resolve(protocol, model, providerConfigId); }
  resolveServiceTiers(protocol: SessionProvider, model: string, providerConfigId?: string) { return this.index.resolveServiceTiers(protocol, model, providerConfigId); }
  findExplicit(protocol: SessionProvider, model: string, providerConfigId?: string) { return this.index.findExplicit(protocol, model, providerConfigId); }

  snapshot() {
    return { revision: this.revision(), policy: this.document(), protocols: structuredClone(protocolOptions),
      customModels: structuredClone(this.state.maintainedModels) };
  }

  async save(input: { revision: string; policy: unknown }) {
    if (this.writing) throw new Error("model_reasoning_policy_busy");
    if (input.revision !== this.revision()) throw new Error("model_reasoning_policy_revision_conflict");
    this.writing = true;
    try {
      const index = compileModelReasoningPolicy(input.policy);
      const disk = await readState(this.filePath);
      if (!disk || disk.fingerprint !== this.fingerprint) throw new Error("model_reasoning_policy_disk_changed");
      if (index.revision() === this.revision()) return this.snapshot();
      const state = updateModelReasoningPolicyState(this.state, index.document());
      await this.writeState(this.filePath, state);
      // 只在原子写入成功后整体切换，磁盘错误不会泄漏半套规则到执行链。
      this.state = state;
      this.index = index;
      this.fingerprint = digest(JSON.stringify(state, null, 2));
      return this.snapshot();
    } finally { this.writing = false; }
  }
}
