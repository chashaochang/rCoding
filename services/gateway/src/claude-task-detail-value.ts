import { sanitizeAgentRuntimeValue, truncateUtf8Text } from "./agent-runtime-sanitize.js";

/** 总字符串预算而非整段 JSON 截断，长 Edit/Write 仍保留路径、前后内容等字段。 */
export function boundedClaudeTaskValue(value: unknown, maxBytes = 64 * 1024): unknown {
  let remaining = maxBytes;
  let nodes = 0;
  const visit = (entry: unknown, depth: number): unknown => {
    if (++nodes > 512 || depth > 6) return "[内容过长，已省略]";
    if (typeof entry === "string") {
      const part = truncateUtf8Text(entry, Math.min(16 * 1024, remaining));
      remaining -= part.retainedBytes;
      return part.truncated ? `${part.text}\n[已省略 ${part.omittedBytes} 字节]` : part.text;
    }
    if (Array.isArray(entry)) {
      const result: unknown[] = [];
      for (const child of entry) {
        if (result.length >= 100 || nodes >= 512) {
          result.push("[其余条目已省略]");
          break;
        }
        result.push(visit(child, depth + 1));
      }
      return result;
    }
    if (entry && typeof entry === "object") {
      const result: Record<string, unknown> = Object.create(null);
      let fields = 0;
      for (const key in entry) {
        if (!Object.hasOwn(entry, key)) continue;
        if (fields++ >= 80 || nodes >= 512) {
          result._omitted = "[其余字段已省略]";
          break;
        }
        result[key.slice(0, 200)] = visit((entry as Record<string, unknown>)[key], depth + 1);
      }
      return result;
    }
    return entry;
  };
  return sanitizeAgentRuntimeValue(visit(value ?? {}, 0));
}
