import { createHash } from "node:crypto";

export type PiInputMode = "steer" | "followUp";
export interface PiInputUpdate {
  inputId: string;
  mode: PiInputMode;
  status: "queued" | "sent" | "cancelled" | "failed";
}
interface Entry extends PiInputUpdate {
  fingerprint: string;
  text?: string;
  promise?: Promise<void>;
  imageFingerprint?: string;
  imageBytes?: number;
}

/** 每轮有界输入账本；SDK 只返回文本队列，按其 steer 优先、同类 FIFO 规则关联 ID。 */
export class PiAgentInputQueue {
  private readonly entries = new Map<string, Entry>();
  private closed = false;
  constructor(private readonly emit: (update: PiInputUpdate) => void) {}

  async submit(id: string, text: string, mode: PiInputMode,
    send: () => Promise<"queued" | "handled">, images = { fingerprint: '', bytes: 0 }): Promise<void> {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(id)) throw new Error("输入标识不正确");
    if (!text.trim() || text.length > 65_536) throw new Error("插话内容为空或过长");
    const fingerprint = createHash("sha256").update(mode + "\0" + text + "\0" + images.fingerprint).digest("hex");
    const existing = this.entries.get(id);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new Error("输入标识已用于其他内容");
      if (existing.status === "cancelled" || existing.status === "failed") throw new Error("这条输入未送入，请使用新的输入标识重试");
      return existing.promise;
    }
    if (this.closed) throw new Error("当前轮次已结束，请继续对话");
    const pending = [...this.entries.values()].filter(e => e.status === "queued");
    // 全轮保留最多 1024 个摘要用于幂等，已消费正文立即释放；待处理正文合计最多 256Ki 字符。
    if (this.entries.size >= 1024 || pending.length >= 32
      || pending.reduce((sum, e) => sum + (e.text?.length ?? 0), 0) + text.length > 262_144
      || pending.reduce((sum, e) => sum + (e.imageBytes ?? 0), 0) + images.bytes > 8 * 1024 * 1024) {
      throw new Error("待处理输入已达上限，请稍后重试");
    }
    const entry: Entry = { inputId: id, fingerprint, text, mode, status: "queued", imageFingerprint: images.fingerprint, imageBytes: images.bytes };
    this.entries.set(id, entry);
    this.publish(entry);
    // 延迟到微任务才调用 SDK，保证同步重入或重复 HTTP 请求也能共享同一 Promise。
    entry.promise = Promise.resolve().then(() => {
      if (this.closed) throw new Error("当前轮次已结束，输入未送入");
      return send();
    }).then(disposition => {
      if (entry.status === "cancelled") throw new Error("当前轮次已结束，输入未送入");
      if (disposition !== "queued" && entry.status !== "sent") {
        throw new Error("输入未进入模型队列");
      }
    }).catch(error => {
      if (entry.status === "queued") { entry.status = "failed"; entry.text = undefined; this.publish(entry); }
      throw error;
    });
    return entry.promise;
  }

  consume(text: string, imageFingerprint = ''): string | undefined {
    for (const mode of ["steer", "followUp"] as const) {
      const entry = [...this.entries.values()].find(e => e.status === "queued" && e.mode === mode && e.text === text && e.imageFingerprint === imageFingerprint);
      if (!entry) continue;
      entry.status = "sent"; entry.text = undefined; this.publish(entry);
      return entry.inputId;
    }
    return undefined;
  }

  close(): void {
    this.closed = true;
    for (const entry of this.entries.values()) {
      if (entry.status !== "queued") continue;
      entry.status = "cancelled"; entry.text = undefined; this.publish(entry);
    }
  }

  private publish(entry: Entry): void {
    this.emit({ inputId: entry.inputId, mode: entry.mode, status: entry.status });
  }
}
