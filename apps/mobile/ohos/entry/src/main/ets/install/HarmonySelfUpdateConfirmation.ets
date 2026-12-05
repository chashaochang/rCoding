// 自身更新会结束当前进程，签名和验签完成后必须再获得一次明确确认。
export class HarmonySelfUpdateConfirmation {
  private sequence: number = 0;
  private pendingId: number = 0;
  private resolve: ((confirmed: boolean) => void) | undefined;
  private timer: number = -1;

  get requestId(): number { return this.pendingId; }

  wait(): Promise<boolean> {
    if (this.resolve) throw new Error('已有应用更新等待确认');
    this.pendingId = ++this.sequence;
    return new Promise<boolean>((resolve) => {
      this.resolve = resolve;
      // 最多保留一个签名包和一个计时器，超时按取消处理，不能无人确认就安装。
      this.timer = setTimeout(() => this.cancel(), 180000);
    });
  }

  respond(requestId: number, confirmed: boolean): void {
    if (!Number.isInteger(requestId) || requestId <= 0 || requestId !== this.pendingId || !this.resolve) {
      throw new Error('应用更新确认已失效，请重新安装');
    }
    const resolve = this.resolve;
    clearTimeout(this.timer);
    this.timer = -1;
    this.resolve = undefined;
    this.pendingId = 0;
    resolve(confirmed);
  }

  cancel(): void {
    if (this.resolve) this.respond(this.pendingId, false);
  }
}
