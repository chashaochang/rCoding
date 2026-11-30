import { readFile, writeFile } from "node:fs/promises";
import { removeCodexMcpOauthCallbackOverrides } from "./codex-mcp-oauth-config.js";

export async function clearCodexMcpOauthCallbackOverrides(
  configPath: string,
): Promise<boolean> {
  let current: string;
  try {
    current = await readFile(configPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }

  const next = removeCodexMcpOauthCallbackOverrides(current);
  if (next === current) {
    return false;
  }
  await writeFile(configPath, next, "utf8");
  return true;
}
