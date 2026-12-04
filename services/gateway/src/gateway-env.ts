import { readFile } from "node:fs/promises";

export async function readGatewayEnvFileValues(
  envPath: string,
): Promise<Record<string, string>> {
  let content: string;
  try {
    content = await readFile(envPath, "utf8");
  } catch (error) {
    if (isNodeErrorWithCode(error, "ENOENT")) {
      return {};
    }
    throw error;
  }

  const values: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    values[key] = value;
  }
  return values;
}

export async function loadGatewayEnvFile(
  envPath: string,
  targetEnv: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const values = await readGatewayEnvFileValues(envPath);
  for (const [key, value] of Object.entries(values)) {
    if (!targetEnv[key]) {
      targetEnv[key] = value;
    }
  }
  // 后续启动横幅、子进程和诊断命令都使用同一个真实来源，禁止重新猜默认路径。
  targetEnv.RCODING_GATEWAY_ENV = envPath;
}

function isNodeErrorWithCode(
  error: unknown,
  code: string,
): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === code;
}
