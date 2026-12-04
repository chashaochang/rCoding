import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { removeRetiredBundledCodexSkills } from "./retired-codex-skills.js";
import { buildCodexCommandInvocation } from "./codex-command.js";
import { buildCodexModelCatalog } from "./codex-model-catalog.js";
import { applyCodexModelCatalogPathToToml, applyCodexProviderConfigsToToml,
  applyCodexUpdatePlanToolConfigToToml, codexProviderApiKeyEnvName } from "./codex-provider-config.js";
import type { GatewayConfig } from "./config.js";
import type { CodexProviderConfig, OpenAiCompatibleProviderConfig } from "./provider-config.js";
import type { RuntimeModelOption } from "./runtime-models.js";

export type CodexRuntimeProvider = CodexProviderConfig | OpenAiCompatibleProviderConfig;
export interface PreparedCodexRuntime {
  homePath: string;
  configPath: string;
  environment: Record<string, string>;
  commandOverrides: string[];
}

const AUTH_ENV = new Set(["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_ORG_ID", "OPENAI_ORGANIZATION",
  "OPENAI_PROJECT_ID", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN", "CODEX_AUTH_JSON", "CODEX_HOME",
  "CODEX_SQLITE_HOME", "CODEX_CONFIG_PATH", "CODEX_MODEL_PROVIDER", "CODEX_THREAD_ID", "CODEX_SESSION_ID"]);
for (const key of ["OPENAI_IDENTITY_TOKEN_FILE", "OPENAI_FEDERATION_RULE_ID", "OPENAI_WORKLOAD_IDENTITY_CONTEXT"]) AUTH_ENV.add(key);

export function isolatedCodexEnvironment(base: NodeJS.ProcessEnv, target: Record<string, string>): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(base).filter(([key]) =>
    !AUTH_ENV.has(key) && !/^RCOD(?:ING|EX)_CODEX_PROVIDER_/.test(key))), ...target };
}

function setRootValue(toml: string, key: string, value: string | undefined): string {
  const lines = toml.split(/\r?\n/);
  let inRoot = true;
  const prefix = value === undefined ? "" : `${key} = ${value}\n`;
  return `${prefix}${lines.filter((line) => {
    if (/^\s*\[/.test(line)) inRoot = false;
    return !inRoot || !new RegExp(`^\\s*${key}\\s*=`).test(line);
  }).join("\n").trim()}\n`;
}

async function privateWrite(filePath: string, content: string): Promise<void> {
  if ((await fs.lstat(filePath).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  }))?.isSymbolicLink()) throw new Error("codex_provider_file_symlink_unsupported");
  const existing = await fs.readFile(filePath, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (existing !== content) {
    const temporary = `${filePath}.${process.pid}.tmp`;
    await fs.writeFile(temporary, content, { mode: 0o600 });
    await fs.rename(temporary, filePath);
  }
  await fs.chmod(filePath, 0o600);
}

/** 只管理 Gateway 自己的目录，永不访问用户全局 auth.json。 */
export class CodexProviderRuntimeConfig {
  readonly rootPath: string;
  private catalogTask?: Promise<unknown>;
  private readonly discovered = new Map<string, RuntimeModelOption[]>();
  private readonly preparations = new Map<string, Promise<PreparedCodexRuntime>>();

  constructor(private readonly config: GatewayConfig,
    private readonly options: { loadBundledCatalog?: () => Promise<unknown> } = {}) {
    this.rootPath = path.join(path.resolve(config.dataDir), "codex-providers");
  }

  homePath(providerId: string): string {
    if (!/^[a-z0-9_-]{1,128}$/i.test(providerId)) throw new Error("invalid_codex_provider_id");
    return path.join(this.rootPath, providerId);
  }

  setDiscoveredModels(providerId: string, models: RuntimeModelOption[]): void {
    this.discovered.set(providerId, structuredClone(models.slice(0, 256)));
  }

  forget(providerId: string): void { this.discovered.delete(providerId); }

  async prepare(provider: CodexRuntimeProvider): Promise<PreparedCodexRuntime> {
    const previous = this.preparations.get(provider.id) ?? Promise.resolve();
    // 创建、发现和启动可能同时准备同一份配置；只串行化目标 ID，不阻塞其他实例。
    const task = previous.catch(() => undefined).then(() => this.prepareLocked(provider));
    this.preparations.set(provider.id, task);
    try { return await task; }
    finally { if (this.preparations.get(provider.id) === task) this.preparations.delete(provider.id); }
  }

  private async prepareLocked(provider: CodexRuntimeProvider): Promise<PreparedCodexRuntime> {
    const homePath = this.homePath(provider.id);
    const configPath = path.join(homePath, "config.toml");
    await fs.mkdir(this.rootPath, { recursive: true, mode: 0o700 });
    if ((await fs.lstat(this.rootPath)).isSymbolicLink()) throw new Error("codex_provider_home_symlink_unsupported");
    await fs.mkdir(homePath, { recursive: true, mode: 0o700 });
    for (const directory of [this.rootPath, homePath]) {
      if ((await fs.lstat(directory)).isSymbolicLink()) throw new Error("codex_provider_home_symlink_unsupported");
      await fs.chmod(directory, 0o700);
    }
    if ((await fs.lstat(configPath).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    }))?.isSymbolicLink()) throw new Error("codex_provider_file_symlink_unsupported");
    // 配置扩展由本实例维护，重启时只更新受管字段，不抹掉已安装扩展。
    let toml = await fs.readFile(configPath, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    });
    const environment: Record<string, string> = { CODEX_HOME: homePath };
    const name = provider.type === "codex" ? "openai" : provider.providerName;
    toml = setRootValue(toml, "model_provider", JSON.stringify(name));
    toml = setRootValue(toml, "cli_auth_credentials_store", '"file"');
    toml = setRootValue(toml, "sqlite_home", JSON.stringify(homePath));
    // 启动与目录使用同一固定默认；名单反序不能换型号，无默认时清除旧受管值。
    const defaultModel = provider.defaultModel?.trim();
    toml = setRootValue(toml, "model", defaultModel ? JSON.stringify(defaultModel) : undefined);
    const commandOverrides = ["-c", `model_provider=${JSON.stringify(name)}`,
      "-c", 'cli_auth_credentials_store="file"', "-c", `sqlite_home=${JSON.stringify(homePath)}`];
    if (provider.type === "openai-compatible") {
      const envKey = codexProviderApiKeyEnvName(provider.id);
      if (provider.apiKey?.trim()) environment[envKey] = provider.apiKey.trim();
      toml = applyCodexProviderConfigsToToml(toml, [{ config: provider, envKey: provider.apiKey ? envKey : undefined,
        requiresOpenAiAuth: false }], name, [], true);
      // 显式 false，不能让第三方端点请求走官方账号认证。
      toml = toml.replace(`[model_providers.${name}]`, `[model_providers.${name}]\nwire_api = "responses"\nrequires_openai_auth = false`);
      commandOverrides.push("-c", `model_providers.${name}={name=${JSON.stringify(provider.displayName)},base_url=${JSON.stringify(provider.baseUrl)},wire_api="responses",requires_openai_auth=false${provider.apiKey ? `,env_key=${JSON.stringify(envKey)}` : ""}}`);
    }
    // 官方与兼容都注入相同策略；官方无保存名单时仅使用 CLI 原生可见名单。
    const bundled = await this.bundledCatalog();
    const discovered = this.discovered.get(provider.id) ?? [];
    let models = (provider.models.length ? provider.models : discovered.map((model) => model.id)).slice(0, 256);
    if (provider.type === "codex" && !models.length) {
      const entries = (bundled as { models?: Array<{ slug?: unknown; visibility?: unknown }> })?.models;
      models = Array.isArray(entries) ? entries.filter((model) => typeof model.slug === "string"
        && model.visibility !== "hidden").map((model) => model.slug as string).slice(0, 256) : [];
    }
    const catalogPath = path.join(homePath, "rcoding-model-catalog.json");
    await privateWrite(catalogPath, JSON.stringify(buildCodexModelCatalog(bundled, models,
      { providerConfigId: provider.id, ...(provider.type === "openai-compatible" ? { useResponsesLite: false } : {}) }), null, 2));
    toml = applyCodexModelCatalogPathToToml(toml, catalogPath);
    commandOverrides.push("-c", `model_catalog_json=${JSON.stringify(catalogPath)}`);
    toml = applyCodexUpdatePlanToolConfigToToml(toml);
    await privateWrite(configPath, toml);
    await removeRetiredBundledCodexSkills(homePath);
    return { homePath, configPath, environment, commandOverrides };
  }

  private async bundledCatalog(): Promise<unknown> {
    if (!this.catalogTask) {
      this.catalogTask = (async () => {
        if (this.options.loadBundledCatalog) return this.options.loadBundledCatalog();
        const command = buildCodexCommandInvocation(this.config, ["debug", "models", "--bundled"]);
        const result = await promisify(execFile)(command.executable, command.args, { timeout: 5000,
          maxBuffer: 16 * 1024 * 1024, env: isolatedCodexEnvironment(process.env, { CODEX_HOME: this.rootPath }) });
        return JSON.parse(result.stdout);
      })().catch((error) => { this.catalogTask = undefined; throw error; });
    }
    return this.catalogTask;
  }
}
