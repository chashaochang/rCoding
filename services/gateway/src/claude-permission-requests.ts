import { randomUUID } from "node:crypto";
import type { CanUseTool, PermissionResult } from "@anthropic-ai/claude-agent-sdk";

type PermissionOptions = Parameters<CanUseTool>[2];
export type ClaudeApprovalDecision = "approved" | "always" | "rejected";
interface PendingPermission {
  sessionId: string;
  turnId: string;
  canRemember: boolean;
  settle(decision: ClaudeApprovalDecision): void;
  close(): void;
}

/** SDK 决定哪些动作需要审批；此处只托管真实回调，不自行扩张授权范围。 */
export class ClaudePermissionRequests {
  private readonly pending = new Map<string, PendingPermission>();

  wait(sessionId: string, turnId: string, input: Record<string, unknown>, options: PermissionOptions,
    opened: (id: string, decisions: ClaudeApprovalDecision[]) => void,
    closed: (id: string) => void): Promise<PermissionResult> {
    if (options.signal?.aborted || this.pending.size >= 128) {
      return Promise.resolve({ behavior: "deny", message: "授权连接已结束或待处理请求过多", interrupt: false });
    }
    // 独立请求 ID 防止跨会话相同 toolUseID 串答；原工具 ID 仍保存在审批原始事件。
    const id = randomUUID();
    const canRemember = options.suppressAlwaysAllowRule !== true && !!options.suggestions?.length;
    const decisions: ClaudeApprovalDecision[] = canRemember
      ? ["approved", "always", "rejected"] : ["approved", "rejected"];
    return new Promise((resolve) => {
      const timer = setTimeout(() => entry.close(), 10 * 60 * 1000);
      const abort = () => entry.close();
      const entry: PendingPermission = { sessionId, turnId, canRemember,
        settle: (decision) => {
          if (!this.pending.delete(id)) return;
          clearTimeout(timer);
          options.signal?.removeEventListener("abort", abort);
          resolve(decision === "rejected"
            ? { behavior: "deny", message: "此次操作未获授权", interrupt: false }
            : { behavior: "allow", updatedInput: input,
              // 单次批准绝不顺带写入 SDK 建议规则；仅用户明确选择记住时返回。
              ...(decision === "always" ? { updatedPermissions: options.suggestions } : {}) });
        },
        close: () => { entry.settle("rejected"); closed(id); },
      };
      this.pending.set(id, entry);
      options.signal?.addEventListener("abort", abort, { once: true });
      try { opened(id, decisions); } catch { entry.close(); }
    });
  }

  resolve(id: string, decision: "approved" | "rejected", remember = false): boolean {
    const entry = this.pending.get(id);
    if (!entry || (remember && !entry.canRemember)) return false;
    entry.settle(decision === "rejected" ? "rejected" : remember ? "always" : "approved");
    return true;
  }

  closeTurn(sessionId: string, turnId: string): void {
    for (const entry of this.pending.values()) {
      if (entry.sessionId === sessionId && entry.turnId === turnId) entry.close();
    }
  }
}
