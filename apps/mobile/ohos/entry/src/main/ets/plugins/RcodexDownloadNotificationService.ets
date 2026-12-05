import { common, WantAgent, wantAgent } from '@kit.AbilityKit';
import { notificationManager } from '@kit.NotificationKit';
import { Log } from '@ohos/flutter_ohos';

const TAG = 'RcodexDownloadNotification';
const FIRST_NOTIFICATION_ID = 4800;
const MAX_NOTIFICATIONS = 8;

class DownloadNotificationState {
  readonly id: number;
  readonly fileName: string;
  pending: Promise<void> = Promise.resolve();
  closed: boolean = false;
  enabled: boolean = false;
  agent: WantAgent | null = null;
  received: number = 0;
  total: number = 0;
  bytesPerSecond: number = 0;

  constructor(id: number, fileName: string) {
    this.id = id;
    this.fileName = fileName;
  }
}

// 连续后台任务的系统提示负责保活；独立通知负责展示真实下载进度。
export default class RcodexDownloadNotificationService {
  private context: common.UIAbilityContext | null = null;
  private readonly tasks = new Map<string, DownloadNotificationState>();
  private templateSupport: Promise<boolean> | null = null;
  private templateDisabled: boolean = false;

  attachContext(context: common.UIAbilityContext): void {
    this.context = context;
  }

  async begin(taskId: string, fileName: string): Promise<void> {
    if (this.context == null || this.tasks.has(taskId) ||
      this.tasks.size >= MAX_NOTIFICATIONS) return;
    const context = this.context;
    const usedIds = new Set<number>();
    this.tasks.forEach((state: DownloadNotificationState) => usedIds.add(state.id));
    let id = FIRST_NOTIFICATION_ID;
    while (usedIds.has(id)) id += 1;
    const safeName = fileName.replace(/[\r\n\u0000-\u001F]/g, ' ').trim().slice(0, 160);
    const state = new DownloadNotificationState(id, safeName || '文件');
    this.tasks.set(taskId, state);
    await this.enqueue(state, async () => {
      // 不再次弹权限框：后台任务申请已经处理授权；拒绝通知不影响文件下载。
      if (!await notificationManager.isNotificationEnabled()) return;
      state.agent = await wantAgent.getWantAgent({
        wants: [{
          bundleName: context.applicationInfo.name,
          abilityName: 'EntryAbility',
        }],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: id,
        actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG],
      });
      state.enabled = true;
      await this.publishProgress(state);
    });
  }

  update(taskId: string, received: number, total: number, bytesPerSecond: number = 0): Promise<void> {
    const state = this.tasks.get(taskId);
    if (state == null || state.closed) return Promise.resolve();
    // 使用聚合的已落盘字节，不按连接分别累计，线路重试不让显示倒退。
    state.received = Math.max(state.received, received);
    if (total > 0) state.total = total;
    state.bytesPerSecond = Number.isFinite(bytesPerSecond) ? Math.max(0, bytesPerSecond) : 0;
    return this.enqueue(state, async () => {
      if (state.enabled) await this.publishProgress(state);
    });
  }

  async finish(taskId: string, outcome: string): Promise<void> {
    const state = this.tasks.get(taskId);
    if (state == null || state.closed) return;
    state.closed = true;
    // 与已有 publish 串行，完成/取消之后不能被迟到更新重新挂起。
    await this.enqueue(state, async () => {
      if (!state.enabled) return;
      if (outcome !== 'completed' && outcome !== 'failed') {
        await notificationManager.cancel(state.id);
        return;
      }
      const completed = outcome === 'completed';
      const request = this.request(
        state,
        completed ? '下载完成' : '下载失败',
        `${state.fileName} · ${completed ? '传输完成，请返回 App 完成保存' : '请返回 App 重试'}`,
        true,
      );
      // 下载完成仅代表缓存就绪，不误报为已经保存到用户目录。
      request.autoDeletedTime = Date.now() + 60_000;
      try {
        await notificationManager.publish(request);
      } catch (_) {
        // 终态发布被系统拒绝时至少尝试移除旧进度，避免遗留“正在下载”。
        await notificationManager.cancel(state.id);
      }
    });
    this.tasks.delete(taskId);
  }

  private enqueue(state: DownloadNotificationState, action: () => Promise<void>): Promise<void> {
    state.pending = state.pending.then(action).catch(() => {
      // 通知服务异常只影响可见提示，不向 Flutter 下载链路抛错。
      Log.w(TAG, '下载通知更新失败');
    });
    return state.pending;
  }

  private async publishProgress(state: DownloadNotificationState): Promise<void> {
    const knownTotal = state.total > 0;
    const percent = knownTotal ? Math.min(99, Math.floor(state.received * 100 / state.total)) : 0;
    const amount = knownTotal
      ? `${this.formatBytes(state.received)} / ${this.formatBytes(state.total)}`
      : `已下载 ${this.formatBytes(state.received)}`;
    const speed = `${this.formatBytes(state.bytesPerSecond)}/s`;
    const title = knownTotal ? `正在下载 · ${percent}% · ${speed}` : `正在下载 · ${speed}`;
    const request = this.request(state, title, `${state.fileName} · ${amount}`, false);
    if (this.templateSupport == null) {
      this.templateSupport = notificationManager.isSupportTemplate('downloadTemplate')
        .catch(() => false);
    }
    if (knownTotal && !this.templateDisabled && await this.templateSupport) {
      request.template = {
        name: 'downloadTemplate',
        data: {
          title: `${title} · ${amount}`,
          fileName: state.fileName,
          progressValue: percent,
        },
      };
      try {
        await notificationManager.publish(request);
        return;
      } catch (_) {
        // 部分系统声明支持模板但拒绝发布时，保留文字百分比和大小。
        this.templateDisabled = true;
        await notificationManager.publish(this.request(state, title, `${state.fileName} · ${amount}`, false));
        return;
      }
    }
    await notificationManager.publish(request);
  }

  private request(
    state: DownloadNotificationState,
    title: string,
    text: string,
    terminal: boolean,
  ): notificationManager.NotificationRequest {
    const request: notificationManager.NotificationRequest = {
      id: state.id,
      content: {
        notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: { title: title, text: text },
      },
      notificationSlotType: notificationManager.SlotType.OTHER_TYPES,
      notificationFlags: {
        soundEnabled: 2,
        vibrationEnabled: 2,
        bannerEnabled: 2,
      },
      tapDismissed: terminal,
      isAlertOnce: true,
    };
    if (state.agent != null) request.wantAgent = state.agent;
    return request;
  }

  private formatBytes(bytes: number): string {
    if (bytes < 1024) return `${Math.floor(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
}
