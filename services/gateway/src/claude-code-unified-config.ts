import {
  buildClaudeCodeConfigSummary,
  claudeRuntimeConfigFromProvider,
  type ClaudeCodeConfigInput,
  type ClaudeCodeConfigSummary,
  type ClaudeCodeRuntimeConfig,
} from "./claude-code-config.js";
import {
  type ClaudeCodeConfigTestResult,
  ClaudeCodeConfigService,
} from "./claude-code-config-service.js";
import type { ClaudeCodeProviderConfig } from "./provider-config.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

/**
 * 统一 Provider 已是 Claude Code 的主配置源；该门面只负责兼容旧 App API
 * 和旧配置文件，避免运行时、诊断与接口各自决定读取哪一份配置。
 */
export class ClaudeCodeUnifiedConfig {
  constructor(
    private readonly unifiedService: UnifiedProviderConfigService,
    private readonly legacyService: ClaudeCodeConfigService,
  ) {}

  getRuntimeConfig(): ClaudeCodeRuntimeConfig {
    const provider = this.getProvider();
    if (!provider) {
      return this.legacyService.getRuntimeConfig();
    }

    return claudeRuntimeConfigFromProvider(provider);
  }

  getSummary(): ClaudeCodeConfigSummary | undefined {
    const provider = this.getProvider();
    return provider
      ? buildClaudeCodeConfigSummary(provider)
      : this.legacyService.getSummary();
  }

  getConfiguredModels(): string[] | undefined {
    return this.getRuntimeConfig().models.slice();
  }

  async testDraft(
    input: ClaudeCodeConfigInput,
  ): Promise<ClaudeCodeConfigTestResult> {
    const provider = this.getProvider();
    if (!provider) {
      return this.legacyService.testDraft(input);
    }

    const result = await this.unifiedService.test(provider.id, input);
    const command = typeof input.command === "string" && input.command.trim()
      ? input.command.trim().slice(0, 160)
      : provider.command;
    return {
      ok: result.ok,
      command,
      version: result.version,
      message: result.message,
    };
  }

  /** 旧 App 保存入口写入统一配置，并同步旧文件供降级版本读取。 */
  async save(
    input: ClaudeCodeConfigInput,
  ): Promise<ClaudeCodeConfigSummary> {
    const provider = this.getProvider();
    if (provider) {
      this.unifiedService.save(provider.id, input);
    } else {
      // 没有统一 Claude Provider 时先复用旧接口的默认值合并语义，再创建。
      await this.legacyService.save(input);
      const runtime = this.legacyService.getRuntimeConfig();
      this.unifiedService.create({
        type: "claude-code",
        displayName: "Claude Code",
        ...runtime,
      });
    }

    await this.syncLegacyMirror();
    return this.getSummary()!;
  }

  /**
   * Console 通过统一 API 修改后同步旧配置镜像。最后一个 Claude Provider
   * 被删除时清除密钥并禁用旧配置，防止运行时从旧文件意外恢复已删除项。
   */
  async syncLegacyMirror(): Promise<void> {
    const provider = this.getProvider();
    if (provider) {
      await this.legacyService.save({
        enabled: provider.enabled,
        command: provider.command,
        homePath: provider.homePath,
        baseUrl: provider.baseUrl ?? "",
        apiKey: provider.apiKey ?? "",
        clearApiKey: !provider.apiKey,
        defaultModel: provider.defaultModel,
        models: provider.models,
        permissionMode: provider.permissionMode,
        autoApprove: provider.autoApprove,
      });
      return;
    }

    const fallback = this.legacyService.getRuntimeConfig();
    await this.legacyService.save({
      ...fallback,
      enabled: false,
      apiKey: "",
      clearApiKey: true,
      models: [],
    });
  }

  private getProvider(): ClaudeCodeProviderConfig | undefined {
    const provider = this.unifiedService.findFirstByType("claude-code");
    return provider?.type === "claude-code" ? provider : undefined;
  }
}
