import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ClaudeCodeRuntimeConfig } from "./claude-code-config.js";
import {
  buildClaudeCodeFlagSettings,
  CLAUDE_CODE_SETTING_SOURCES,
} from "./claude-code-config-service.js";

export interface ClaudeSettingsOverlay {
  options: {
    settingSources: Array<(typeof CLAUDE_CODE_SETTING_SOURCES)[number]>;
    settings?: string;
  };
  dispose(): Promise<void>;
}

/**
 * SDK 会把 settings 对象序列化进 --settings 参数，连带暴露 Provider 密钥。
 * 使用独占的临时目录（mkdtemp 默认 0700）和 0600 文件，只把路径交给 CLI。
 * 不改用户配置；文件保留到 Query 结束，避免 CLI 初始化/重读时丢失 flag 设置。
 */
export async function createClaudeSettingsOverlay(
  runtime: ClaudeCodeRuntimeConfig,
): Promise<ClaudeSettingsOverlay> {
  const options: ClaudeSettingsOverlay["options"] = {
    settingSources: [...CLAUDE_CODE_SETTING_SOURCES],
  };
  const settings = buildClaudeCodeFlagSettings(runtime);
  if (!settings) return { options, dispose: async () => {} };

  const directory = await mkdtemp(path.join(os.tmpdir(), "rcoding-claude-settings-"));
  const settingsPath = path.join(directory, "settings.json");
  let disposal: Promise<void> | undefined;
  const dispose = () => disposal ??= rm(directory, { recursive: true, force: true }).catch((error: NodeJS.ErrnoException) => {
    // 清理失败不能打断轮次收尾；日志只记录错误码，不输出设置内容或密钥。
    console.error("[claude-settings] 临时设置清理失败", error.code ?? "unknown");
  });
  try {
    await writeFile(settingsPath, JSON.stringify(settings), { mode: 0o600, flag: "wx" });
    return { options: { ...options, settings: settingsPath }, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
