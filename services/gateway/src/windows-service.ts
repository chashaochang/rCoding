import { Console } from "node:console";
import { createHash, randomUUID } from "node:crypto";
import {
  createWriteStream,
  readFileSync,
  rmSync,
} from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

const MAX_PENDING_LOG_LINE_CHARS = 64 * 1024;

export interface WindowsServiceTaskInput {
  author: string;
  userId: string;
  launcherPath: string;
  configPath: string;
  workingDirectory: string;
}

export interface WindowsLauncherConfigInput {
  nodePath: string;
  cliPath: string;
  workingDirectory: string;
  outputLogPath: string;
  errorLogPath: string;
}

export interface WindowsLauncherConfig
  extends WindowsLauncherConfigInput {
  version: 1;
}

export interface WindowsLauncherInstallInput {
  architecture: string;
  assetPath: string;
  configDirectory: string;
}

export interface WindowsServicePaths {
  logDirectory: string;
  outputLogPath: string;
  errorLogPath: string;
  statePath: string;
}

export interface WindowsServiceState {
  pid: number;
  port: number;
  version: string;
  startedAt: string;
  homeDirectory: string;
}

export interface WindowsServiceReadyInput {
  previousState?: WindowsServiceState;
  timeoutMs: number;
  pollIntervalMs: number;
}

export interface WindowsServiceReadyDependencies {
  readState: () => Promise<WindowsServiceState | undefined>;
  isProcessAlive: (pid: number) => boolean;
  isHealthy: (port: number) => Promise<boolean>;
  now?: () => number;
  delay?: (milliseconds: number) => Promise<void>;
}

export interface WindowsServiceStopInput {
  state?: WindowsServiceState;
  timeoutMs: number;
  pollIntervalMs: number;
}

export interface WindowsServiceStopDependencies {
  isProcessAlive: (pid: number) => boolean;
  now?: () => number;
  delay?: (milliseconds: number) => Promise<void>;
}

export interface WindowsServiceLogWriterOptions {
  startupId: string;
  channel: "stdout" | "stderr";
  now?: () => Date;
}

export function resolveWindowsTaskUser(
  env: NodeJS.ProcessEnv,
): string | undefined {
  const username = env.USERNAME?.trim();
  if (!username) {
    return undefined;
  }

  const domain = env.USERDOMAIN?.trim();
  return domain ? `${domain}\\${username}` : username;
}

export function resolveWindowsLauncherAssetPath(
  architecture: string,
  cliPath: string,
): string {
  const assetDirectory = {
    x64: "windows-x64",
    arm64: "windows-arm64",
  }[architecture];
  if (!assetDirectory) {
    throw new Error(
      `Unsupported Windows architecture: ${architecture}`,
    );
  }

  return path.win32.join(
    path.win32.dirname(cliPath),
    "windows-launcher",
    assetDirectory,
    "rcoding-windows-launcher.exe",
  );
}

export function buildWindowsLauncherConfig(
  input: WindowsLauncherConfigInput,
): WindowsLauncherConfig {
  return {
    version: 1,
    ...input,
  };
}

export function encodeWindowsLauncherConfig(
  config: WindowsLauncherConfig,
): Buffer {
  return Buffer.from(`${JSON.stringify(config, null, 2)}\n`, "utf8");
}

export function buildVersionedWindowsLauncherName(
  payload: Buffer,
): string {
  const digest = createHash("sha256").update(payload).digest("hex");
  return `rcoding-windows-launcher-${digest.slice(0, 16)}.exe`;
}

export function verifyWindowsLauncherPayload(
  payload: Buffer,
  architecture: string,
): void {
  const expectedMachine = {
    x64: 0x8664,
    arm64: 0xaa64,
  }[architecture];
  if (!expectedMachine) {
    throw new Error(
      `Unsupported Windows architecture: ${architecture}`,
    );
  }
  if (
    payload.length < 0x100 ||
    payload[0] !== 0x4d ||
    payload[1] !== 0x5a
  ) {
    throw new Error("Windows launcher is not a valid MZ executable.");
  }

  const peOffset = payload.readUInt32LE(0x3c);
  if (
    peOffset + 24 + 70 > payload.length ||
    payload.toString("ascii", peOffset, peOffset + 4) !==
      "PE\u0000\u0000"
  ) {
    throw new Error("Windows launcher has an invalid PE header.");
  }

  const machine = payload.readUInt16LE(peOffset + 4);
  if (machine !== expectedMachine) {
    throw new Error(
      `Windows launcher machine is 0x${machine.toString(16)}.`,
    );
  }

  const optionalHeaderOffset = peOffset + 24;
  if (payload.readUInt16LE(optionalHeaderOffset) !== 0x20b) {
    throw new Error("Windows launcher is not PE32+.");
  }
  const subsystem = payload.readUInt16LE(optionalHeaderOffset + 68);
  if (subsystem !== 2) {
    throw new Error(
      `Windows launcher must use the GUI subsystem, received ${subsystem}.`,
    );
  }
}

export async function installWindowsLauncherAsset(
  input: WindowsLauncherInstallInput,
): Promise<string> {
  const payload = await readFile(input.assetPath);
  verifyWindowsLauncherPayload(payload, input.architecture);
  await mkdir(input.configDirectory, { recursive: true });

  const launcherPath = path.join(
    input.configDirectory,
    buildVersionedWindowsLauncherName(payload),
  );
  const existing = await readOptionalFile(launcherPath);
  if (existing) {
    if (!existing.equals(payload)) {
      throw new Error(
        `Installed Windows launcher content does not match its SHA256 name: ${launcherPath}`,
      );
    }
    return launcherPath;
  }

  try {
    await writeFile(launcherPath, payload, {
      flag: "wx",
      mode: 0o700,
    });
  } catch (error) {
    if (!isNodeErrorWithCode(error, "EEXIST")) {
      throw error;
    }
    const concurrent = await readFile(launcherPath);
    if (!concurrent.equals(payload)) {
      throw new Error(
        `Concurrent Windows launcher install produced unexpected content: ${launcherPath}`,
      );
    }
  }
  return launcherPath;
}

export async function cleanupWindowsLauncherFiles(
  configDirectory: string,
  currentLauncherPath: string,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(configDirectory, {
      withFileTypes: true,
    });
  } catch (error) {
    if (isNodeErrorWithCode(error, "ENOENT")) {
      return;
    }
    throw error;
  }

  const currentPath = path.resolve(currentLauncherPath);
  const launchers = await Promise.all(
    entries
      .filter(
        (entry) =>
          entry.isFile() &&
          /^rcod(?:ing|ex)-windows-launcher-[0-9a-f]{16}\.exe$/i.test(
            entry.name,
          ),
      )
      .map(async (entry) => {
        const filePath = path.join(configDirectory, entry.name);
        return {
          filePath,
          current: path.resolve(filePath) === currentPath,
          modifiedAt: (await stat(filePath)).mtimeMs,
        };
      }),
  );

  const previous = launchers
    .filter((launcher) => !launcher.current)
    .sort((left, right) => right.modifiedAt - left.modifiedAt)[0];
  const keep = new Set(
    [
      ...launchers
        .filter((launcher) => launcher.current)
        .map((launcher) => launcher.filePath),
      previous?.filePath,
    ].filter((filePath): filePath is string => Boolean(filePath)),
  );

  for (const launcher of launchers) {
    if (keep.has(launcher.filePath)) {
      continue;
    }
    try {
      await rm(launcher.filePath, { force: true });
    } catch (error) {
      if (
        isNodeErrorWithCode(error, "EBUSY") ||
        isNodeErrorWithCode(error, "EPERM")
      ) {
        continue;
      }
      throw error;
    }
  }
}

export async function removeWindowsLauncherArtifacts(
  configDirectory: string,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(configDirectory, {
      withFileTypes: true,
    });
  } catch (error) {
    if (isNodeErrorWithCode(error, "ENOENT")) {
      return;
    }
    throw error;
  }

  const exactNames = new Set([
    "windows-launcher.json",
    "windows-launcher-error.log",
    "windows-service-launcher.ps1",
    "windows-service-task.xml",
  ]);
  for (const entry of entries) {
    if (
      !entry.isFile() ||
      (!exactNames.has(entry.name) &&
        !/^rcod(?:ing|ex)-windows-launcher-[0-9a-f]{16}\.exe$/i.test(
          entry.name,
        ))
    ) {
      continue;
    }
    await rm(path.join(configDirectory, entry.name), {
      force: true,
    });
  }
}

export function buildWindowsServiceTaskXml(
  input: WindowsServiceTaskInput,
): string {
  const author = xmlEscape(input.author);
  const userId = xmlEscape(input.userId);
  const launcherPath = xmlEscape(input.launcherPath);
  const workingDirectory = xmlEscape(input.workingDirectory);
  const argumentsValue = xmlEscape(`"${input.configPath}"`);

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>${author}</Author>
    <Description>rCoding Gateway current-user background service</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${userId}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${userId}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${launcherPath}</Command>
      <Arguments>${argumentsValue}</Arguments>
      <WorkingDirectory>${workingDirectory}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

export function encodeWindowsServiceTaskXml(xml: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(xml, "utf16le"),
  ]);
}

export function buildWindowsServicePaths(
  dataDirectory: string,
): WindowsServicePaths {
  const logDirectory = path.win32.join(dataDirectory, "logs");
  return {
    logDirectory,
    outputLogPath: path.win32.join(logDirectory, "service.log"),
    errorLogPath: path.win32.join(
      logDirectory,
      "service-error.log",
    ),
    statePath: path.win32.join(dataDirectory, "service-state.json"),
  };
}

export function normalizeWindowsServiceEnvironment(
  env: NodeJS.ProcessEnv,
  homeDirectory: string,
): NodeJS.ProcessEnv {
  return {
    ...env,
    HOME: homeDirectory,
    USERPROFILE: homeDirectory,
  };
}

export async function rotateWindowsServiceLog(
  logPath: string,
  maxBytes = 5 * 1024 * 1024,
): Promise<void> {
  let current;
  try {
    current = await stat(logPath);
  } catch {
    return;
  }
  if (current.size <= maxBytes) {
    return;
  }

  const backupPath = `${logPath}.1`;
  await rm(backupPath, { force: true });
  await rename(logPath, backupPath);
}

export async function createWindowsServiceConsole(
  paths: WindowsServicePaths,
): Promise<Console> {
  await mkdir(paths.logDirectory, { recursive: true });
  await rotateWindowsServiceLog(paths.outputLogPath);
  await rotateWindowsServiceLog(paths.errorLogPath);
  const outputFile = createWriteStream(paths.outputLogPath, {
    flags: "a",
    encoding: "utf8",
  });
  const errorFile = createWriteStream(paths.errorLogPath, {
    flags: "a",
    encoding: "utf8",
  });
  const startupId = randomUUID();
  const output = createWindowsServiceLogWriter(outputFile, {
    startupId,
    channel: "stdout",
  });
  const error = createWindowsServiceLogWriter(errorFile, {
    startupId,
    channel: "stderr",
  });
  return new Console({
    stdout: output,
    stderr: error,
    colorMode: false,
  });
}

export function createWindowsServiceLogWriter(
  target: Writable,
  options: WindowsServiceLogWriterOptions,
): Writable {
  const decoder = new StringDecoder("utf8");
  const now = options.now ?? (() => new Date());
  let pending = "";

  const formatLine = (line: string, newline: boolean): string => (
    `[${now().toISOString()}][startup=${options.startupId}][${options.channel}] ${line}`
    + (newline ? "\n" : "")
  );

  const drainPending = (final: boolean): string => {
    let output = "";
    let newlineIndex = pending.indexOf("\n");
    while (newlineIndex >= 0) {
      output += formatLine(pending.slice(0, newlineIndex), true);
      pending = pending.slice(newlineIndex + 1);
      newlineIndex = pending.indexOf("\n");
    }
    // Console 正常会逐行写入；固定上限只用于防御异常长且永不换行的输出。
    while (pending.length > MAX_PENDING_LOG_LINE_CHARS) {
      output += formatLine(pending.slice(0, MAX_PENDING_LOG_LINE_CHARS), true);
      pending = pending.slice(MAX_PENDING_LOG_LINE_CHARS);
    }
    if (final && pending) {
      output += formatLine(pending, false);
      pending = "";
    }
    return output;
  };

  const writeOutput = (
    output: string,
    callback: (error?: Error | null) => void,
  ): void => {
    if (!output) {
      callback();
      return;
    }
    target.write(output, "utf8", callback);
  };

  return new Writable({
    write(chunk, _encoding, callback) {
      pending += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      writeOutput(drainPending(false), callback);
    },
    final(callback) {
      pending += decoder.end();
      writeOutput(drainPending(true), callback);
    },
  });
}

export async function writeWindowsServiceState(
  statePath: string,
  state: WindowsServiceState,
): Promise<void> {
  await mkdir(path.dirname(statePath), { recursive: true });
  const temporaryPath = `${statePath}.${process.pid}.tmp`;
  await writeFile(
    temporaryPath,
    `${JSON.stringify(state, null, 2)}\n`,
    "utf8",
  );
  await rename(temporaryPath, statePath);
}

export async function readWindowsServiceState(
  statePath: string,
): Promise<WindowsServiceState | undefined> {
  let payload: unknown;
  try {
    payload = JSON.parse(await readFile(statePath, "utf8"));
  } catch {
    return undefined;
  }

  if (!isWindowsServiceState(payload)) {
    return undefined;
  }
  return payload;
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function isGatewayHealthy(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
      signal: AbortSignal.timeout(1_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function waitForWindowsServiceReady(
  input: WindowsServiceReadyInput,
  dependencies: WindowsServiceReadyDependencies,
): Promise<WindowsServiceState> {
  const now = dependencies.now ?? Date.now;
  const wait = dependencies.delay ?? delay;
  const startedAt = now();

  while (now() - startedAt <= input.timeoutMs) {
    const state = await dependencies.readState();
    const isNewState =
      state &&
      (!input.previousState ||
        state.pid !== input.previousState.pid ||
        state.startedAt !== input.previousState.startedAt);
    if (
      state &&
      isNewState &&
      dependencies.isProcessAlive(state.pid) &&
      (await dependencies.isHealthy(state.port))
    ) {
      return state;
    }
    await wait(input.pollIntervalMs);
  }

  throw new Error(
    `Windows Gateway service did not become ready within ${input.timeoutMs}ms.`,
  );
}

export async function waitForWindowsServiceStopped(
  input: WindowsServiceStopInput,
  dependencies: WindowsServiceStopDependencies,
): Promise<void> {
  if (!input.state) {
    return;
  }
  const now = dependencies.now ?? Date.now;
  const wait = dependencies.delay ?? delay;
  const startedAt = now();

  while (now() - startedAt <= input.timeoutMs) {
    if (!dependencies.isProcessAlive(input.state.pid)) {
      return;
    }
    await wait(input.pollIntervalMs);
  }

  throw new Error(
    `Windows Gateway service PID ${input.state.pid} did not stop within ${input.timeoutMs}ms.`,
  );
}

export function removeWindowsServiceStateSync(
  statePath: string,
  expectedPid: number,
): void {
  try {
    const payload = JSON.parse(readFileSync(statePath, "utf8")) as {
      pid?: unknown;
    };
    if (payload.pid === expectedPid) {
      rmSync(statePath, { force: true });
    }
  } catch {
    // 状态文件缺失或已被新进程替换时无需处理。
  }
}

function isWindowsServiceState(
  value: unknown,
): value is WindowsServiceState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const state = value as Record<string, unknown>;
  return (
    typeof state.pid === "number" &&
    Number.isInteger(state.pid) &&
    state.pid > 0 &&
    typeof state.port === "number" &&
    Number.isInteger(state.port) &&
    state.port > 0 &&
    typeof state.version === "string" &&
    typeof state.startedAt === "string" &&
    typeof state.homeDirectory === "string"
  );
}

async function readOptionalFile(
  filePath: string,
): Promise<Buffer | undefined> {
  try {
    return await readFile(filePath);
  } catch (error) {
    if (isNodeErrorWithCode(error, "ENOENT")) {
      return undefined;
    }
    throw error;
  }
}

function isNodeErrorWithCode(
  error: unknown,
  code: string,
): error is NodeJS.ErrnoException {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === code
  );
}

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
