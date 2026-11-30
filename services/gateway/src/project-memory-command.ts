type Observation = { kind: "commit"; oid: string };
/** 工具退出状态只留会话日志；这里只取待仓库复核的提交对象，不直接采信 stdout。 */
export function commandObservation(item: Record<string, unknown>): Observation | undefined {
  if (item.type !== "commandExecution" || typeof item.command !== "string" || item.command.length > 1400
    || typeof item.exitCode !== "number" || !Number.isInteger(item.exitCode) || Math.abs(item.exitCode) > 255
    || (item.status !== undefined && !["completed", "failed"].includes(String(item.status)))) return;
  const wrapped = item.command.match(/^(?:(?:\/usr)?\/bin\/)?(?:bash|sh|zsh) -lc '([^']+)'$/u);
  const command = (wrapped?.[1] ?? item.command).trim();
  if (/[\n\r`$<>|;\\]/u.test(command)) return;
  const commit = /^(?:git add (?:-- )?[\w./* -]{1,900} && )?git commit (?:-m|--message) (?:"[^"&#]{1,240}"|'[^'&#]{1,240}')$/u;
  if (item.exitCode === 0 && commit.test(command) && typeof item.aggregatedOutput === "string") {
    const header = item.aggregatedOutput.slice(0, 320).match(/^\[[^\]\s]{1,100}(?: \(root-commit\))? ([0-9a-f]{7,64})\] /u);
    return header && { kind: "commit", oid: header[1]! } || undefined;
  }
  return undefined;
}
