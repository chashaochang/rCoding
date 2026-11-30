import type { ServerResponse } from "node:http";

/** 生命周期按响应结束计量，慢下载客户端也占用额度，防止响应缓冲无限叠加。 */
export class HttpReadBudget {
  private active = 0;
  constructor(private readonly limit = 4) {}
  acquire(response: Pick<ServerResponse, "once">): boolean {
    if (this.active >= this.limit) return false;
    this.active++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.active--;
    };
    response.once("finish", release);
    response.once("close", release);
    return true;
  }
}
