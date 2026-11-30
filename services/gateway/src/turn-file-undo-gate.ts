import { within } from "./turn-file-undo-files.js";
import { TurnFileUndoError } from "./turn-file-undo-types.js";

export const overlapsUndoWorkspace = (a: string, b: string): boolean => within(a, b) || within(b, a);

/** 启动中的任务也占用工作区，填补创建/续聊尚未写入 running 状态的窗口。 */
export class TurnFileUndoGate {
  private readonly leases = new Set<{ root: string; kind: "run" | "write" }>();
  enter(root: string, kind: "run" | "write"): () => void {
    if ([...this.leases].some((item) => overlapsUndoWorkspace(item.root, root) && (kind === "write" || item.kind === "write"))) {
      throw new TurnFileUndoError("workspace_busy");
    }
    const lease = { root, kind };
    this.leases.add(lease);
    return () => { this.leases.delete(lease); };
  }
}
