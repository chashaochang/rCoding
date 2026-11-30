export const CLAUDE_DIFF_TEXT_LIMIT = 64 * 1024;

type RecordValue = Record<string, unknown>;
export interface ClaudeFileDiff {
  diff: string;
  diffTruncated: boolean;
  insertions: number;
  deletions: number;
  fileChanged: boolean;
  fileChangeKind: 'created' | 'modified' | 'deleted';
}
export function claudeRecord(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
}

/** 只使用本次工具结果，不查询工作区；保留完整计数，但正文采用固定预算。 */
export function claudeFileDiff(result: RecordValue, filePath: string): ClaudeFileDiff | undefined {
  const hunks = result.structuredPatch;
  const gitDiff = claudeRecord(result.gitDiff);
  const direct = [result.diff, result.patch, typeof result.gitDiff === 'string' ? result.gitDiff : gitDiff?.patch]
    .find((value): value is string => typeof value === 'string');
  // structuredPatch 是本次 Edit 的操作差异；gitDiff 可能包含已有工作区改动，不能覆盖它。
  if (Array.isArray(hunks)) {
    const hasOldContent = hunks.some(raw => Number(claudeRecord(raw)?.oldLines) > 0);
    const output = writer(filePath, result.type === 'create' && !hasOldContent);
    for (const raw of hunks) {
      const hunk = claudeRecord(raw);
      if (!hunk || !Array.isArray(hunk.lines)) continue;
      const numbers = ['oldStart', 'oldLines', 'newStart', 'newLines'].map(key => hunk[key]);
      if (!numbers.every(n => Number.isSafeInteger(n) && Number(n) >= 0)) continue;
      output.append(`@@ -${numbers[0]},${numbers[1]} +${numbers[2]},${numbers[3]} @@\n`);
      for (const line of hunk.lines) {
        if (typeof line !== 'string' || !/^[ +\\-]/.test(line)) continue;
        output.line(line, true);
      }
    }
    return output.finish();
  }
  if (direct !== undefined && /^--- /m.test(direct) && /^\+\+\+ /m.test(direct)) {
    // 多文件 gitDiff 不属于一次 Write/Edit 的可靠操作结果，宁可不展示也不归因其他文件。
    const headers = direct.matchAll(/^diff --git /gm);
    headers.next();
    if (!headers.next().done) return undefined;
    const target = direct.match(/^\+\+\+ (?:b\/)?([^\r\n\t]+)/m)?.[1];
    const source = direct.match(/^--- (?:a\/)?([^\r\n\t]+)/m)?.[1];
    const actualPath = target === '/dev/null' ? source : target;
    // 结果中的补丁必须属于调用指定文件，不能把 git diff 的其他文件归入本次写入。
    if (actualPath !== filePath) return undefined;
    const output = writer(filePath, false, false);
    let body = false;
    for (const line of linesOf(direct, false)) {
      if (line.startsWith('@@ ')) body = true;
      output.line(line, body);
    }
    const parsed = output.finish();
    parsed.fileChangeKind = /^--- \/dev\/null(?:\r?$|\t)/m.test(direct) || /^new file mode /m.test(direct)
      ? 'created' : /^\+\+\+ \/dev\/null(?:\r?$|\t)/m.test(direct) || /^deleted file mode /m.test(direct) ? 'deleted' : 'modified';
    return parsed;
  }
  // null 既可能表示原文件缺失，也可能表示 SDK 未提供旧正文；不能单独当新增证据。
  const before = typeof result.originalFile === 'string' ? result.originalFile : undefined;
  const after = typeof result.content === 'string' ? result.content : undefined;
  const created = result.type === 'create';
  if (after !== undefined && (created || before !== undefined)) {
    const output = writer(filePath, created);
    if (before === after) return output.finish();
    const oldLines = before === undefined ? 0 : lineCount(before);
    const newLines = lineCount(after);
    output.append(`@@ -${oldLines ? 1 : 0},${oldLines} +${newLines ? 1 : 0},${newLines} @@\n`);
    if (before !== undefined) {
      for (const line of linesOf(before, false)) output.line(`-${line}`, true);
      if (before && !before.endsWith('\n')) output.append('\\ No newline at end of file\n');
    }
    for (const line of linesOf(after, false)) output.line(`+${line}`, true);
    // 没有换行符时补标准标记，避免把完整覆盖内容冒充带末尾换行的补丁。
    if (after && !after.endsWith('\n')) output.append('\\ No newline at end of file\n');
    const parsed = output.finish();
    parsed.fileChanged ||= created;
    return parsed;
  }
  return undefined;
}

function* linesOf(text: string, keepLastEmpty = true): Generator<string> {
  let offset = 0;
  while (offset < text.length) {
    const end = text.indexOf('\n', offset);
    if (end < 0) { yield text.slice(offset); return; }
    yield text.slice(offset, end);
    offset = end + 1;
  }
  if (keepLastEmpty && text.endsWith('\n')) yield '';
}
function lineCount(text: string): number {
  let count = text && !text.endsWith('\n') ? 1 : 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++;
  return count;
}
function writer(filePath: string, created: boolean, headers = true) {
  let diff = '', diffTruncated = false, insertions = 0, deletions = 0;
  const append = (text: string) => {
    const remaining = CLAUDE_DIFF_TEXT_LIMIT - diff.length;
    if (text.length > remaining) diffTruncated = true;
    if (remaining > 0) diff += text.slice(0, remaining);
  };
  // 转义换行防止路径伪造文件头；绝对路径仍然保留用于文件面板定位。
  const safePath = filePath.replace(/[\r\n]/g, '_');
  if (headers) append(`--- ${created ? '/dev/null' : `a/${safePath}`}\n+++ b/${safePath}\n`);
  return {
    append,
    line(line: string, body = false) {
      if (line.startsWith('+') && (body || !line.startsWith('+++'))) insertions++;
      if (line.startsWith('-') && (body || !line.startsWith('---'))) deletions++;
      append(`${line}\n`);
    },
    finish(): ClaudeFileDiff {
      return { diff, diffTruncated, insertions, deletions, fileChanged: insertions + deletions > 0,
        fileChangeKind: created ? 'created' : 'modified' };
    },
  };
}
