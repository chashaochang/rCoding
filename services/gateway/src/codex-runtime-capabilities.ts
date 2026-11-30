import { execFile } from "node:child_process";
import { buildCodexCommandInvocation } from "./codex-command.js";
import type { GatewayConfig } from "./config.js";

const MINIMUM_NAMED_PERMISSIONS_VERSION = [0, 147, 0] as const;

export interface AssistantSessionCapability {
  supported: boolean;
  reason: "codex_version_too_old" | "codex_version_unknown" | null;
  codexVersion?: string;
}

export interface GatewayProtocolCapabilities {
  assistantSessions: AssistantSessionCapability;
  agentTimeline: {
    version: 1;
    live: true;
    history: "session-timeline";
    content: "session-content";
    maxPageItems: 200;
    contentPageBytes: 262144;
    contentDownload: true;
  };
}

interface CodexVersionCommandResult {
  stdout: string;
  stderr: string;
}

interface CodexRuntimeCapabilityDependencies {
  runVersionCommand?: (
    executable: string,
    args: string[],
    timeoutMs: number,
  ) => Promise<CodexVersionCommandResult>;
}

export function parseCodexVersion(output: string): string | undefined {
  return output.match(/(?:^|\s)(\d+\.\d+\.\d+)(?:\s|$)/u)?.[1];
}

export function namedPermissionsSupported(output: string): boolean {
  const version = parseCodexVersion(output);
  if (!version) {
    return false;
  }
  const parts = version.split(".").map((item) => Number.parseInt(item, 10));
  for (let index = 0; index < MINIMUM_NAMED_PERMISSIONS_VERSION.length; index += 1) {
    const current = parts[index] ?? 0;
    const minimum = MINIMUM_NAMED_PERMISSIONS_VERSION[index] ?? 0;
    if (current > minimum) {
      return true;
    }
    if (current < minimum) {
      return false;
    }
  }
  return true;
}

export function createGatewayProtocolCapabilities(
  assistantSessions: AssistantSessionCapability,
): GatewayProtocolCapabilities {
  return {
    assistantSessions,
    agentTimeline: {
      version: 1,
      live: true,
      history: "session-timeline",
      content: "session-content",
      maxPageItems: 200,
      contentPageBytes: 262144,
      contentDownload: true,
    },
  };
}

export class CodexRuntimeCapabilityService {
  private capabilityPromise?: Promise<AssistantSessionCapability>;
  private readonly runVersionCommand: NonNullable<
    CodexRuntimeCapabilityDependencies["runVersionCommand"]
  >;

  constructor(
    private readonly config: Pick<
      GatewayConfig,
      "codexCommand" | "codexCommandArgs" | "codexCommandDisplay" | "codexRuntimeAvailable"
    >,
    dependencies: CodexRuntimeCapabilityDependencies = {},
  ) {
    this.runVersionCommand = dependencies.runVersionCommand
      ?? defaultRunVersionCommand;
  }

  reset(): void {
    this.capabilityPromise = undefined;
  }

  getAssistantSessionCapability(): Promise<AssistantSessionCapability> {
    this.capabilityPromise ??= this.probeAssistantSessionCapability();
    return this.capabilityPromise;
  }

  private async probeAssistantSessionCapability(): Promise<AssistantSessionCapability> {
    if (this.config.codexRuntimeAvailable === false) {
      return { supported: false, reason: "codex_version_unknown" };
    }
    try {
      const invocation = buildCodexCommandInvocation(this.config, ["--version"]);
      const result = await this.runVersionCommand(
        invocation.executable,
        invocation.args,
        2_000,
      );
      const output = `${result.stdout}\n${result.stderr}`.trim();
      const codexVersion = parseCodexVersion(output);
      if (!codexVersion) {
        return { supported: false, reason: "codex_version_unknown" };
      }
      return namedPermissionsSupported(output)
        ? { supported: true, reason: null, codexVersion }
        : {
            supported: false,
            reason: "codex_version_too_old",
            codexVersion,
          };
    } catch {
      return { supported: false, reason: "codex_version_unknown" };
    }
  }
}

function defaultRunVersionCommand(
  executable: string,
  args: string[],
  timeoutMs: number,
): Promise<CodexVersionCommandResult> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      args,
      { timeout: timeoutMs, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}
