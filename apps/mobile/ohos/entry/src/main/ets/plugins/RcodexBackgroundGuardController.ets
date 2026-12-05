import { common, wantAgent } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { Log } from '@ohos/flutter_ohos';
import RcodexBackgroundGuardClient from './RcodexBackgroundGuardClient';
import {
  BackgroundGuardAuthConfig,
  BackgroundGuardClientError,
  ConsecutiveFailurePolicy,
  GuardSnapshot,
} from './RcodexBackgroundGuardModels';
import RcodexNotificationService from './RcodexNotificationService';
import RcodexWidgetUpdater from '../widget/RcodexWidgetUpdater';

const TAG = 'RcodexBackgroundGuard';
const ENTRY_ABILITY_NAME = 'EntryAbility';
const BACKGROUND_MODE_NAME = 'dataTransfer';
const BACKGROUND_WANT_REQUEST_CODE = 4710;
const ACTIVE_DELAY_MS = 15_000;
const IDLE_DELAY_MS = 60_000;
const RETRY_DELAY_MS = 1_000;
const MAX_ALERT_KEYS = 24;

export default class RcodexBackgroundGuardController {
  private static readonly INSTANCE = new RcodexBackgroundGuardController();

  static getInstance(): RcodexBackgroundGuardController {
    return RcodexBackgroundGuardController.INSTANCE;
  }

  private context: common.UIAbilityContext | null = null;
  private client: RcodexBackgroundGuardClient | null = null;
  private notificationService: RcodexNotificationService | null = null;
  private enabled: boolean = false;
  private running: boolean = false;
  private suspended: boolean = false;
  private syncing: boolean = false;
  private recovering: boolean = false;
  private timerId: number = -1;
  private loopGeneration: number = 0;
  private continuousTaskId: number = -1;
  private transferLeaseCount: number = 0;
  private transferActivation: Promise<boolean> | null = null;
  private continuousTaskUserCancelled: boolean = false;
  private previousSnapshot: GuardSnapshot | null = null;
  private activeConfigIdentity: string = '';
  private lastMessage: string = '未开启。开启后系统会常驻 rCoding 后台任务通知。';
  private readonly failurePolicy = new ConsecutiveFailurePolicy();
  private readonly alertedKeys: string[] = [];
  private listenersRegistered: boolean = false;

  private readonly cancelCallback = (
    info: backgroundTaskManager.ContinuousTaskCancelInfo,
  ): void => {
    Log.w(
      TAG,
      `收到连续任务取消事件，eventId=${info.id}, activeId=${this.continuousTaskId}, reason=${info.reason}`,
    );
    if (!this.matchesContinuousTask(info.id)) {
      return;
    }
    this.running = false;
    this.suspended = false;
    this.continuousTaskId = -1;
    this.stopLoop();
    if (info.reason === backgroundTaskManager.ContinuousTaskCancelReason.USER_CANCEL ||
      info.reason === backgroundTaskManager.ContinuousTaskCancelReason.USER_CANCEL_REMOVE_NOTIFICATION) {
      this.continuousTaskUserCancelled = true;
      this.enabled = false;
      this.lastMessage = '后台守候已由系统通知关闭。';
      this.client?.persistEnabled(false).catch((error: Object) => {
        this.logError('保存后台守候关闭状态失败', error);
      });
      return;
    }
    if (this.enabled) {
      this.lastMessage = '后台守候被系统停止，将在下次打开 App 时尝试恢复。';
    }
  };

  private readonly suspendCallback = (
    info: backgroundTaskManager.ContinuousTaskSuspendInfo,
  ): void => {
    if (!this.matchesContinuousTask(info.continuousTaskId)) {
      return;
    }
    this.suspended = info.suspendState;
    this.running = !info.suspendState;
    if (info.suspendState) {
      if (this.enabled) {
        this.stopLoop();
        this.lastMessage = '后台守候已开启，系统暂时挂起低流量连续任务。';
      }
      return;
    }
    if (this.enabled) {
      this.lastMessage = '后台守候运行中，锁屏后会继续同步任务状态。';
      this.scheduleSync(0);
    }
  };

  private readonly activeCallback = (
    info: backgroundTaskManager.ContinuousTaskActiveInfo,
  ): void => {
    if (!this.matchesContinuousTask(info.id)) {
      return;
    }
    this.suspended = false;
    this.running = true;
    if (this.enabled) {
      this.lastMessage = '后台守候运行中，锁屏后会继续同步任务状态。';
      this.scheduleSync(0);
    }
  };

  attachContext(context: common.UIAbilityContext): void {
    this.context = context;
    this.client = new RcodexBackgroundGuardClient(context);
    this.notificationService = new RcodexNotificationService(context);
    this.registerContinuousTaskListeners();
  }

  onAbilityForeground(context: common.UIAbilityContext): void {
    this.attachContext(context);
    this.recoverActiveTasks().catch((error: Object) => {
      this.logError('前台恢复连续后台任务失败', error);
    });
  }

  async getStatus(): Promise<Map<string, Object>> {
    const client = this.requireClient();
    if (!this.supportsContinuousTask()) {
      this.enabled = false;
      this.running = false;
      this.suspended = false;
      return this.statusMap(await client.loadAuthConfig() != null);
    }
    this.enabled = await client.loadEnabled();
    await this.refreshContinuousTaskState();
    if (this.enabled && !this.running && !this.suspended) {
      await this.recoverIfEnabled();
    }
    const hasConfig = await client.loadAuthConfig() != null;
    return this.statusMap(hasConfig);
  }

  async start(): Promise<Map<string, Object>> {
    const client = this.requireClient();
    if (!this.supportsContinuousTask()) {
      this.enabled = false;
      this.running = false;
      this.suspended = false;
      return this.statusMap(await client.loadAuthConfig() != null);
    }
    const config = await client.loadAuthConfig();
    if (config == null) {
      this.enabled = false;
      this.running = false;
      this.suspended = false;
      this.lastMessage = '未连接 Gateway，登录后可开启后台守候。';
      await client.persistEnabled(false);
      return this.statusMap(false);
    }

    await this.refreshContinuousTaskState();
    if (this.running || this.suspended) {
      this.continuousTaskUserCancelled = false;
      this.enabled = true;
      await client.persistEnabled(true);
      if (this.running) {
        this.scheduleSync(0);
      }
      return this.statusMap(true);
    }

    const notificationService = this.requireNotificationService();
    if (!await notificationService.ensureNotificationEnabled()) {
      throw new Error('请先允许 rCoding 发送通知，再开启后台守候。');
    }

    await this.startContinuousTask();
    this.continuousTaskUserCancelled = false;
    this.enabled = true;
    this.running = true;
    this.suspended = false;
    this.lastMessage = '后台守候运行中，锁屏后会继续同步任务状态。';
    await client.persistEnabled(true);
    this.scheduleSync(0);
    return this.statusMap(true);
  }

  async stop(): Promise<Map<string, Object>> {
    const client = this.requireClient();
    this.enabled = false;
    this.lastMessage = '未开启。开启后系统会常驻 rCoding 后台任务通知。';
    await client.persistEnabled(false);
    this.stopLoop();
    if (this.transferLeaseCount === 0) {
      await this.stopContinuousTask();
    }
    this.resetSnapshotState();
    return this.statusMap(await client.loadAuthConfig() != null);
  }

  async acquireDataTransferLease(): Promise<boolean> {
    if (!this.supportsContinuousTask()) {
      return false;
    }
    this.transferLeaseCount += 1;
    this.continuousTaskUserCancelled = false;
    if (this.transferActivation != null) {
      const active = await this.transferActivation;
      if (!active) {
        this.transferLeaseCount -= 1;
      }
      return active;
    }
    const activation = this.activateDataTransferTask();
    this.transferActivation = activation;
    try {
      const active = await activation;
      if (!active) {
        this.transferLeaseCount -= 1;
      }
      return active;
    } finally {
      if (this.transferActivation === activation) {
        this.transferActivation = null;
      }
    }
  }

  async releaseDataTransferLease(): Promise<void> {
    if (this.transferLeaseCount <= 0) {
      return;
    }
    this.transferLeaseCount -= 1;
    if (this.transferLeaseCount > 0 || this.enabled) {
      return;
    }
    await this.stopContinuousTask();
    this.continuousTaskUserCancelled = false;
  }

  async recoverIfEnabled(): Promise<void> {
    if (!this.supportsContinuousTask()) {
      return;
    }
    if (this.recovering) {
      return;
    }
    this.recovering = true;
    try {
      const client = this.requireClient();
      this.enabled = await client.loadEnabled();
      if (!this.enabled) {
        return;
      }

      await this.refreshContinuousTaskState();
      if (this.running || this.suspended) {
        if (this.running) {
          this.scheduleSync(0);
        }
        return;
      }

      const config = await client.loadAuthConfig();
      if (config == null) {
        this.lastMessage = '后台守候已开启，连接 Gateway 后会自动恢复。';
        return;
      }
      if (!await this.requireNotificationService().isNotificationEnabled()) {
        this.lastMessage = '后台守候已开启，请允许通知后重新进入 App 恢复。';
        return;
      }

      await this.startContinuousTask();
      this.continuousTaskUserCancelled = false;
      this.running = true;
      this.suspended = false;
      this.lastMessage = '后台守候运行中，锁屏后会继续同步任务状态。';
      this.scheduleSync(0);
    } catch (error) {
      this.running = false;
      this.lastMessage = '后台守候恢复失败，请关闭后重新开启。';
      this.logError('恢复后台守候失败', error as Object);
    } finally {
      this.recovering = false;
    }
  }

  private async startContinuousTask(): Promise<void> {
    try {
      const context = this.requireContext();
      const launchAgent = await wantAgent.getWantAgent({
        wants: [
          {
            bundleName: context.applicationInfo.name,
            abilityName: ENTRY_ABILITY_NAME,
            parameters: {
              rcodexBackgroundGuard: true,
            },
          },
        ],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: BACKGROUND_WANT_REQUEST_CODE,
        actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG],
      });
      const notification = await backgroundTaskManager.startBackgroundRunning(
        context,
        [BACKGROUND_MODE_NAME],
        launchAgent,
      );
      this.continuousTaskId = notification.continuousTaskId ?? -1;
      if (this.continuousTaskId <= 0) {
        await this.refreshContinuousTaskState();
      }
    } catch (error) {
      throw error as Error;
    }
  }

  private async stopContinuousTask(): Promise<void> {
    const context = this.context;
    if (context != null && this.supportsContinuousTask()) {
      try {
        if (this.continuousTaskId > 0) {
          await backgroundTaskManager.stopBackgroundRunning(
            context,
            this.continuousTaskId,
          );
        } else if (this.running || this.suspended) {
          await backgroundTaskManager.stopBackgroundRunning(context);
        }
      } catch (error) {
        // 系统任务已被取消时，释放租约仍视为成功。
        this.logError('停止连续任务时系统已无活动任务', error as Object);
      }
    }
    this.continuousTaskId = -1;
    this.running = false;
    this.suspended = false;
  }

  private async activateDataTransferTask(): Promise<boolean> {
    try {
      this.enabled = await this.requireClient().loadEnabled();
      await this.refreshContinuousTaskState();
      if (this.running || this.suspended) {
        if (this.enabled && this.running) {
          this.scheduleSync(0);
        }
        return true;
      }
      if (!await this.requireNotificationService().ensureNotificationEnabled()) {
        return false;
      }
      await this.startContinuousTask();
      this.running = true;
      this.suspended = false;
      if (this.enabled) {
        this.scheduleSync(0);
      }
      return true;
    } catch (error) {
      this.logError('启动文件下载后台任务失败', error as Object);
      return false;
    }
  }

  private async recoverActiveTasks(): Promise<void> {
    await this.recoverIfEnabled();
    if (this.transferLeaseCount <= 0 ||
      this.continuousTaskUserCancelled ||
      this.running ||
      this.suspended) {
      return;
    }
    if (!await this.requireNotificationService().isNotificationEnabled()) {
      return;
    }
    await this.startContinuousTask();
    this.running = true;
    this.suspended = false;
  }

  private async refreshContinuousTaskState(): Promise<void> {
    const context = this.context;
    if (context == null) {
      return;
    }
    try {
      const tasks = await backgroundTaskManager.getAllContinuousTasks(
        context,
        true,
      );
      for (let index = 0; index < tasks.length; index++) {
        const task = tasks[index];
        if (task.abilityName === ENTRY_ABILITY_NAME &&
          task.backgroundModes.indexOf(BACKGROUND_MODE_NAME) >= 0) {
          this.continuousTaskId = task.continuousTaskId;
          this.suspended = task.suspendState;
          this.running = !task.suspendState;
          return;
        }
      }
      this.continuousTaskId = -1;
      this.running = false;
      this.suspended = false;
    } catch (error) {
      this.logError('查询连续任务状态失败', error as Object);
    }
  }

  private scheduleSync(delayMs: number): void {
    if (!this.enabled || !this.running || this.suspended) {
      return;
    }
    if (this.timerId >= 0) {
      clearTimeout(this.timerId);
    }
    const generation = this.loopGeneration;
    this.timerId = setTimeout(() => {
      this.timerId = -1;
      this.runSync(generation).catch((error: Object) => {
        this.logError('后台同步循环异常', error);
      });
    }, delayMs);
  }

  private async runSync(generation: number): Promise<void> {
    if (!this.canContinueLoop(generation)) {
      return;
    }
    if (this.syncing) {
      this.scheduleSync(RETRY_DELAY_MS);
      return;
    }

    this.syncing = true;
    let nextDelay = IDLE_DELAY_MS;
    try {
      nextDelay = await this.syncOnce();
    } catch (error) {
      if (this.failurePolicy.recordFailure()) {
        this.lastMessage = 'rCoding 连接不稳定，后台会自动重试。';
      }
      this.logError('后台同步失败', error as Object);
    } finally {
      this.syncing = false;
    }
    if (this.canContinueLoop(generation)) {
      this.scheduleSync(nextDelay);
    }
  }

  private async syncOnce(): Promise<number> {
    const client = this.requireClient();
    const config = await client.loadAuthConfig();
    if (config == null) {
      this.lastMessage = '后台守候等待 Gateway 登录态。';
      this.resetSnapshotState();
      return IDLE_DELAY_MS;
    }
    this.resetForConfigChange(config);

    let snapshot: GuardSnapshot;
    try {
      snapshot = await client.fetchSummary(config);
    } catch (error) {
      const currentError = error as Error;
      if (currentError instanceof BackgroundGuardClientError &&
        currentError.code === 'unauthorized') {
        this.lastMessage = 'Gateway 登录已失效，打开 App 重新连接后会继续守候。';
        this.previousSnapshot = null;
        this.failurePolicy.reset();
        return IDLE_DELAY_MS;
      }
      if (this.failurePolicy.recordFailure()) {
        this.lastMessage = 'rCoding 连接不稳定，后台会自动重试。';
      }
      this.logError('读取 Gateway 摘要失败', currentError);
      return IDLE_DELAY_MS;
    }

    // 后台守候已拿到同一份有界摘要，顺手推给卡片，避免桌面卡片另起一次请求。
    const context = this.context;
    if (context != null) {
      RcodexWidgetUpdater.getInstance()
        .publishSnapshot(context, config, snapshot)
        .catch((error: Object) => {
          this.logError('后台摘要同步到桌面卡片失败', error);
        });
    }

    this.failurePolicy.recordSuccess();
    await this.maybeAlert(this.previousSnapshot, snapshot);
    this.previousSnapshot = snapshot;
    this.lastMessage = this.guardStatusMessage(snapshot);
    return snapshot.hasActiveWork ? ACTIVE_DELAY_MS : IDLE_DELAY_MS;
  }

  private async maybeAlert(
    previous: GuardSnapshot | null,
    current: GuardSnapshot,
  ): Promise<void> {
    // 首次同步只建立基线，避免开启守候后把已有待办当成新事件提醒。
    if (previous == null) {
      return;
    }

    if (previous.pendingTotal <= 0 && current.pendingTotal > 0) {
      await this.publishAlert(
        `pending:${current.primarySessionId}:${current.pendingTotal}`,
        'approvalRequested',
        'rCoding 需要你确认',
        current.pendingSummary.length === 0
          ? '有新的授权或输入请求等待处理'
          : current.pendingSummary,
      );
    }

    if (previous.primarySessionId === current.primarySessionId &&
      previous.isRunningLike &&
      current.statusLabel === '已完成') {
      await this.publishAlert(
        `completed:${current.primarySessionId}:${current.timestamp}`,
        'sessionCompleted',
        'rCoding 已完成',
        current.primaryTitle.length === 0
          ? '当前任务已经处理完成'
          : current.primaryTitle,
      );
    }

    if (previous.primarySessionId === current.primarySessionId &&
      previous.isRunningLike &&
      current.statusLabel === '执行失败') {
      await this.publishAlert(
        `failed:${current.primarySessionId}:${current.timestamp}`,
        'sessionFailed',
        'rCoding 执行失败',
        current.primaryTitle.length === 0
          ? '当前任务执行失败，请打开 App 查看'
          : current.primaryTitle,
      );
    }
  }

  private async publishAlert(
    key: string,
    cueType: string,
    title: string,
    body: string,
  ): Promise<void> {
    if (this.alertedKeys.indexOf(key) >= 0) {
      return;
    }
    try {
      await this.requireNotificationService().publishCueNotification(
        cueType,
        title,
        body,
      );
      this.alertedKeys.push(key);
      while (this.alertedKeys.length > MAX_ALERT_KEYS) {
        this.alertedKeys.shift();
      }
    } catch (error) {
      this.logError('发布后台守候提醒失败', error as Object);
    }
  }

  private resetForConfigChange(config: BackgroundGuardAuthConfig): void {
    const identity = config.identity();
    if (identity === this.activeConfigIdentity) {
      return;
    }
    // Gateway 空间切换后不能沿用旧空间的状态基线或提醒去重键。
    this.activeConfigIdentity = identity;
    this.previousSnapshot = null;
    this.failurePolicy.reset();
    this.alertedKeys.splice(0, this.alertedKeys.length);
  }

  private resetSnapshotState(): void {
    this.previousSnapshot = null;
    this.activeConfigIdentity = '';
    this.failurePolicy.reset();
    this.alertedKeys.splice(0, this.alertedKeys.length);
  }

  private guardStatusMessage(snapshot: GuardSnapshot): string {
    if (snapshot.pendingTotal > 0) {
      return `后台守候运行中，待处理 ${snapshot.pendingTotal} 项。`;
    }
    if (snapshot.runningCount > 0) {
      return `后台守候运行中，正在执行 ${snapshot.runningCount} 个任务。`;
    }
    return '后台守候运行中，当前没有活跃任务。';
  }

  private statusMap(hasConfig: boolean): Map<string, Object> {
    const status = new Map<string, Object>();
    const supported = this.supportsContinuousTask();
    status.set('supported', supported);
    status.set('enabled', this.enabled);
    status.set('running', this.enabled && this.running && !this.suspended);
    if (!supported) {
      status.set('message', '当前设备不支持鸿蒙连续后台任务。');
    } else if (!hasConfig && !this.enabled) {
      status.set('message', '未连接 Gateway，登录后可开启后台守候。');
    } else {
      status.set('message', this.lastMessage);
    }
    return status;
  }

  private canContinueLoop(generation: number): boolean {
    return generation === this.loopGeneration &&
      this.enabled &&
      this.running &&
      !this.suspended;
  }

  private stopLoop(): void {
    this.loopGeneration += 1;
    if (this.timerId >= 0) {
      clearTimeout(this.timerId);
      this.timerId = -1;
    }
  }

  private matchesContinuousTask(taskId: number): boolean {
    return this.continuousTaskId <= 0 || this.continuousTaskId === taskId;
  }

  private registerContinuousTaskListeners(): void {
    if (this.listenersRegistered || !this.supportsContinuousTask()) {
      return;
    }
    try {
      backgroundTaskManager.on('continuousTaskCancel', this.cancelCallback);
      backgroundTaskManager.on('continuousTaskSuspend', this.suspendCallback);
      backgroundTaskManager.on('continuousTaskActive', this.activeCallback);
      this.listenersRegistered = true;
    } catch (error) {
      this.logError('注册连续任务监听失败', error as Object);
    }
  }

  private requireContext(): common.UIAbilityContext {
    if (this.context == null) {
      throw new Error('UIAbilityContext 未就绪');
    }
    return this.context;
  }

  private supportsContinuousTask(): boolean {
    return canIUse(
      'SystemCapability.ResourceSchedule.BackgroundTaskManager.ContinuousTask',
    );
  }

  private requireClient(): RcodexBackgroundGuardClient {
    if (this.client == null) {
      throw new Error('后台守候客户端未就绪');
    }
    return this.client;
  }

  private requireNotificationService(): RcodexNotificationService {
    if (this.notificationService == null) {
      throw new Error('通知服务未就绪');
    }
    return this.notificationService;
  }

  private logError(message: string, error: Object): void {
    const businessError = error as BusinessError;
    Log.e(
      TAG,
      `${message}，code=${businessError.code}, message=${businessError.message}`,
    );
  }
}
