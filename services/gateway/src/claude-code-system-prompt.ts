import { promises as fs } from "node:fs";
import path from "node:path";

/** 与 SDK Options.systemPrompt 的 preset 形态一致，单独声明避免测试依赖 SDK 类型。 */
export interface ClaudeCodePresetSystemPrompt {
  type: "preset";
  preset: "claude_code";
  append: string;
  snapshot: boolean;
}

// Claude CLI 加载 project 设置时会自行读取这些文件，Gateway 不再重复注入。
const CLI_LOADED_INSTRUCTION_FILES = ["CLAUDE.md", path.join(".claude", "CLAUDE.md")];
// CLI 不认识 AGENTS.md；rCoding 工作区普遍以它为主，由 Gateway 补充。
const PROJECT_INSTRUCTION_FILES = ["AGENTS.md"];
const MAX_INSTRUCTION_FILE_BYTES = 32 * 1024;
const MAX_TOTAL_INSTRUCTION_BYTES = 64 * 1024;
const MAX_PARENT_LEVELS = 8;

export const CLAUDE_CODE_RCODING_APPEND = [
  "# rCoding 远程协作约定",
  "- 你正通过 rCoding 远程会话工作，用户在手机或网页上实时查看你的过程输出和工具调用。",
  "- 跟随用户使用的语言交流；用户使用中文时，回复、计划、进度说明、工具调用前后的解释和最终总结都使用简体中文，思考过程也尽量使用中文。",
  "- 代码、命令、文件路径、标识符和报错原文保持原样，不要翻译。",
  "- 过程说明保持简短：说明正在做什么、发现了什么、下一步是什么；避免空洞的过渡句。",
  "- 结束时给出结论和改动摘要，必要时列出未完成事项或需要用户确认的点。",
].join("\n");

/**
 * Claude CLI 按 settingSources 自行加载 CLAUDE.md；这里只补充它不认识的 AGENTS.md
 * （从 git 根目录到工作区），作为项目说明追加到预设提示词后。
 */
export async function buildClaudeCodeSystemPrompt(
  workspacePath: string,
): Promise<ClaudeCodePresetSystemPrompt> {
  const sections = [CLAUDE_CODE_RCODING_APPEND];
  const projectInstructions = await readProjectInstructions(workspacePath);
  if (projectInstructions) {
    sections.push(projectInstructions);
  }
  return {
    type: "preset",
    preset: "claude_code",
    append: sections.join("\n\n"),
    // 开启快照：系统提示词在会话首个请求时固定下来，后续请求与 resume 原样复用。
    // 关闭快照时每次请求都重新渲染，任何差异都会让 prompt cache 从系统提示词处断开，
    // 长会话会反复重写十几万 token 的缓存，首 token 明显变慢。代价是会话中途修改的
    // AGENTS.md 要到新会话或上下文压缩后才生效。
    snapshot: true,
  };
}

async function readProjectInstructions(workspacePath: string): Promise<string | undefined> {
  const directories = await instructionDirectories(workspacePath);
  const blocks: string[] = [];
  const seen = new Set<string>();
  // CLAUDE.md 常是指向 AGENTS.md 的软链接：CLI 已读到同一份内容时跳过，避免注入两遍。
  for (const directory of directories) {
    for (const fileName of CLI_LOADED_INSTRUCTION_FILES) {
      const realPath = await realPathOf(path.join(directory, fileName));
      if (realPath) seen.add(realPath);
    }
  }
  let totalBytes = 0;
  for (const directory of directories) {
    for (const fileName of PROJECT_INSTRUCTION_FILES) {
      const filePath = path.join(directory, fileName);
      const content = await readInstructionFile(filePath, seen);
      if (!content) {
        continue;
      }
      const bytes = Buffer.byteLength(content, "utf8");
      if (totalBytes + bytes > MAX_TOTAL_INSTRUCTION_BYTES) {
        return joinInstructionBlocks(blocks);
      }
      totalBytes += bytes;
      const label = path.relative(workspacePath, filePath) || fileName;
      blocks.push(`## ${label.split(path.sep).join("/")}\n\n${content}`);
    }
  }
  return joinInstructionBlocks(blocks);
}

function joinInstructionBlocks(blocks: string[]): string | undefined {
  if (blocks.length === 0) {
    return undefined;
  }
  return [
    "# 项目说明",
    "以下内容来自工作区的项目说明文件，执行任务时必须遵守；越靠后的文件离工作目录越近，冲突时以靠后的为准。",
    ...blocks,
  ].join("\n\n");
}

/** 返回从 git 根目录到工作区的目录列表（根在前）；找不到 git 根时只读工作区本身。 */
async function instructionDirectories(workspacePath: string): Promise<string[]> {
  const start = path.resolve(workspacePath);
  const chain = [start];
  let current = start;
  for (let level = 0; level < MAX_PARENT_LEVELS; level += 1) {
    if (await pathExists(path.join(current, ".git"))) {
      return chain.reverse();
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
    chain.push(current);
  }
  return [start];
}

async function readInstructionFile(
  filePath: string,
  seen: Set<string>,
): Promise<string | undefined> {
  try {
    const realPath = await fs.realpath(filePath);
    // CLAUDE.md 常是指向 AGENTS.md 的软链接，按真实路径去重。
    if (seen.has(realPath)) {
      return undefined;
    }
    seen.add(realPath);
    const stat = await fs.stat(realPath);
    if (!stat.isFile() || stat.size === 0) {
      return undefined;
    }
    const handle = await fs.open(realPath, "r");
    try {
      const buffer = Buffer.alloc(Math.min(stat.size, MAX_INSTRUCTION_FILE_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const text = buffer.subarray(0, bytesRead).toString("utf8").trim();
      if (!text) {
        return undefined;
      }
      return stat.size > MAX_INSTRUCTION_FILE_BYTES
        ? `${text}\n\n（文件过长，已截断）`
        : text;
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

async function realPathOf(target: string): Promise<string | undefined> {
  try {
    return await fs.realpath(target);
  } catch {
    return undefined;
  }
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}
