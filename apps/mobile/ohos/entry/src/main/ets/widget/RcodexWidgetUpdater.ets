import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { preferences } from '@kit.ArkData';
import { util } from '@kit.ArkTS';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import formBindingData from '@ohos.app.form.formBindingData';
import formProvider from '@ohos.app.form.formProvider';
import { Log } from '@ohos/flutter_ohos';
import RcodexBackgroundGuardClient from '../plugins/RcodexBackgroundGuardClient';
import {
  BackgroundGuardAuthConfig,
  BackgroundGuardClientError,
  GuardSnapshot,
} from '../plugins/RcodexBackgroundGuardModels';

const TAG = 'RcodexWidgetUpdater';
const PREFERENCES_NAME = 'RcodexWidgetPreferences';
const PREF_FORM_IDS = 'form_ids';
const PREF_CARD_CACHE = 'card_cache';
const PREF_CARD_CONFIG_IDENTITY = 'card_config_identity';
const MAX_FORM_IDS = 32;
const MAX_GATEWAY_NAME_LENGTH = 64;
const MAX_TITLE_LENGTH = 48;
const MAX_ACTIVITY_LENGTH = 120;

interface RcodexWidgetDataPayload {
  gatewayName?: string;
  title?: string;
  status?: string;
  activity?: string;
  runningCount?: number;
  waitingApprovalCount?: number;
  pendingInputCount?: number;
  updatedAt?: string;
  connected?: boolean;
  message?: string;
}

export interface RcodexWidgetData {
  gatewayName: string;
  title: string;
  status: string;
  activity: string;
  runningCount: number;
  waitingApprovalCount: number;
  pendingInputCount: number;
  updatedAt: string;
  connected: boolean;
  message: string;
}

export default class RcodexWidgetUpdater {
  private static readonly INSTANCE = new RcodexWidgetUpdater();

  static getInstance(): RcodexWidgetUpdater {
    return RcodexWidgetUpdater.INSTANCE;
  }

  private preferenceStore: preferences.Preferences | null = null;
  private cachedData: RcodexWidgetData | null = null;
  private cachedIdentity: string = '';
  private refreshing: boolean = false;
  private pendingRefresh: boolean = false;

  createBindingData(
    context: common.Context,
    data?: RcodexWidgetData,
  ): formBindingData.FormBindingData {
    const current = data ?? this.loadInitialDataSync(context);
    // 卡片进程对动态 number/bool 字段的绑定兼容性不稳定，统一转成文本状态。
    return formBindingData.createFormBindingData({
      gatewayName: current.gatewayName,
      title: current.title,
      status: current.status,
      activity: current.activity,
      runningCountText: `${current.runningCount}`,
      waitingApprovalCountText: `${current.waitingApprovalCount}`,
      pendingInputCountText: `${current.pendingInputCount}`,
      updatedAt: current.updatedAt,
      message: current.message,
      presentationState: this.presentationState(current),
    });
  }

  async addForm(context: common.Context, formId: string): Promise<void> {
    const normalized = this.normalizeFormId(formId);
    if (normalized.length === 0) {
      return;
    }
    const formIds = await this.loadFormIds(context);
    if (formIds.indexOf(normalized) < 0) {
      formIds.push(normalized);
      await this.saveFormIds(context, formIds);
    }
    await this.refreshAll(context);
  }

  async removeForm(context: common.Context, formId: string): Promise<void> {
    const normalized = this.normalizeFormId(formId);
    if (normalized.length === 0) {
      return;
    }
    const formIds = await this.loadFormIds(context);
    const nextIds = formIds.filter((item: string) => item !== normalized);
    if (nextIds.length !== formIds.length) {
      await this.saveFormIds(context, nextIds);
    }
  }

  async refreshForm(context: common.Context, formId: string): Promise<boolean> {
    const normalized = this.normalizeFormId(formId);
    if (normalized.length > 0) {
      const formIds = await this.loadFormIds(context);
      if (formIds.indexOf(normalized) < 0) {
        formIds.push(normalized);
        await this.saveFormIds(context, formIds);
      }
    }
    return await this.refreshAll(context);
  }

  async refreshAll(context: common.Context): Promise<boolean> {
    const formIds = await this.loadFormIds(context);
    if (formIds.length === 0) {
      return false;
    }

    if (this.refreshing) {
      this.pendingRefresh = true;
      return false;
    }

    this.refreshing = true;
    try {
      do {
        this.pendingRefresh = false;
        const currentIds = await this.loadFormIds(context);
        if (currentIds.length === 0) {
          return false;
        }
        const data = await this.refreshData(context);
        await this.updateForms(context, currentIds, data);
      } while (this.pendingRefresh);
      return true;
    } finally {
      this.refreshing = false;
    }
  }

  async publishSnapshot(
    context: common.Context,
    config: BackgroundGuardAuthConfig,
    snapshot: GuardSnapshot,
  ): Promise<void> {
    const formIds = await this.loadFormIds(context);
    if (formIds.length === 0) {
      return;
    }
    const currentConfig = new RcodexBackgroundGuardClient(context)
      .loadAuthConfigSync();
    const identity = this.configIdentity(config);
    if (currentConfig == null || this.configIdentity(currentConfig) !== identity) {
      return;
    }
    const data = await this.persistCachedData(
      context,
      this.fromSnapshot(snapshot),
      identity,
    );
    await this.updateForms(context, formIds, data);
  }

  private async refreshData(context: common.Context): Promise<RcodexWidgetData> {
    const client = new RcodexBackgroundGuardClient(context);
    const config = client.loadAuthConfigSync();
    if (config == null) {
      return await this.persistCachedData(
        context,
        this.disconnectedData('打开 App 连接 Gateway'),
        '',
      );
    }
    const requestIdentity = this.configIdentity(config);
    const cached = await this.loadCachedData(context, requestIdentity);

    try {
      const snapshot = await client.fetchSummary(config);
      const currentConfig = client.loadAuthConfigSync();
      if (currentConfig == null ||
        this.configIdentity(currentConfig) !== requestIdentity) {
        this.pendingRefresh = true;
        return this.loadInitialDataSync(context);
      }
      return await this.persistCachedData(
        context,
        this.fromSnapshot(snapshot),
        requestIdentity,
      );
    } catch (error) {
      const currentError = error as Error;
      if (currentError instanceof BackgroundGuardClientError &&
        currentError.code === 'unauthorized') {
        return await this.persistCachedData(
          context,
          this.disconnectedData('Gateway 登录已失效'),
          requestIdentity,
        );
      }
      this.logError('刷新桌面卡片摘要失败', currentError);
      return cached ?? this.offlineData();
    }
  }

  private async updateForms(
    context: common.Context,
    formIds: string[],
    data: RcodexWidgetData,
  ): Promise<void> {
    const staleFormIds: string[] = [];

    for (let index = 0; index < formIds.length; index++) {
      const formId = formIds[index];
      try {
        await formProvider.updateForm(
          formId,
          this.createBindingData(context, data),
        );
      } catch (error) {
        const businessError = error as BusinessError;
        if (businessError.code === 16501001) {
          staleFormIds.push(formId);
        }
        this.logError(`更新桌面卡片失败，formId=${formId}`, error as Object);
      }
    }

    if (staleFormIds.length > 0) {
      const nextIds = formIds.filter((item: string) => (
        staleFormIds.indexOf(item) < 0
      ));
      await this.saveFormIds(context, nextIds);
    }
  }

  private fromSnapshot(snapshot: GuardSnapshot): RcodexWidgetData {
    const hasPending = snapshot.pendingTotal > 0;
    const hasRunning = snapshot.runningCount > 0;
    const title = snapshot.primaryTitle.length === 0
      ? '当前没有活跃任务'
      : snapshot.primaryTitle;
    let status = snapshot.statusLabel;
    if (status.length === 0) {
      status = hasPending ? '待处理' : (hasRunning ? '执行中' : '空闲');
    }

    let activity = snapshot.pendingSummary.length > 0
      ? snapshot.pendingSummary
      : snapshot.activitySummary;
    if (activity.length === 0) {
      activity = hasPending
        ? '有授权或输入请求等待处理'
        : (hasRunning ? '任务正在执行' : '当前没有活跃任务');
    }

    return {
      gatewayName: this.clampText(
        snapshot.gatewayName,
        MAX_GATEWAY_NAME_LENGTH,
      ),
      title: this.clampText(title, MAX_TITLE_LENGTH),
      status: this.clampText(status, 24),
      activity: this.clampText(activity, MAX_ACTIVITY_LENGTH),
      runningCount: snapshot.runningCount,
      waitingApprovalCount: snapshot.pendingApprovalCount,
      pendingInputCount: snapshot.pendingInputCount,
      updatedAt: this.formatUpdatedAt(snapshot.timestamp),
      connected: true,
      message: hasPending
        ? `待处理 ${snapshot.pendingTotal} 项`
        : (hasRunning ? `运行中 ${snapshot.runningCount} 项` : '已同步'),
    };
  }

  private disconnectedData(message: string): RcodexWidgetData {
    return {
      gatewayName: 'rCoding',
      title: '连接 Gateway',
      status: '未连接',
      activity: '打开 App 后选择可用 Gateway',
      runningCount: 0,
      waitingApprovalCount: 0,
      pendingInputCount: 0,
      updatedAt: this.formatUpdatedAt(''),
      connected: false,
      message: message,
    };
  }

  private offlineData(): RcodexWidgetData {
    return {
      gatewayName: 'rCoding',
      title: 'Gateway 暂不可达',
      status: '离线',
      activity: '检查当前网络或 Gateway 服务状态',
      runningCount: 0,
      waitingApprovalCount: 0,
      pendingInputCount: 0,
      updatedAt: this.formatUpdatedAt(''),
      connected: false,
      message: '点按打开 App',
    };
  }

  private loadInitialDataSync(context: common.Context): RcodexWidgetData {
    try {
      const config = new RcodexBackgroundGuardClient(context)
        .loadAuthConfigSync();
      if (config == null) {
        return this.disconnectedData('打开 App 连接 Gateway');
      }
      return this.loadCachedDataSync(context, this.configIdentity(config)) ?? {
        gatewayName: 'rCoding',
        title: '正在同步任务状态',
        status: '同步中',
        activity: '正在读取 Gateway 摘要',
        runningCount: 0,
        waitingApprovalCount: 0,
        pendingInputCount: 0,
        updatedAt: this.formatUpdatedAt(''),
        connected: true,
        message: '请稍候',
      };
    } catch (error) {
      this.logError('读取桌面卡片初始数据失败', error as Object);
      return this.offlineData();
    }
  }

  private async loadCachedData(
    context: common.Context,
    identity: string,
  ): Promise<RcodexWidgetData | null> {
    if (this.cachedData != null && this.cachedIdentity === identity) {
      return this.cachedData;
    }
    const store = await this.preferences(context);
    const storedIdentity = await store.get(PREF_CARD_CONFIG_IDENTITY, '');
    if (storedIdentity !== identity) {
      return null;
    }
    const rawValue = await store.get(PREF_CARD_CACHE, '');
    if (typeof rawValue !== 'string' || rawValue.length === 0) {
      return null;
    }
    try {
      const payload = JSON.parse(rawValue) as RcodexWidgetDataPayload;
      const data = this.normalizeData(payload);
      this.cachedData = data;
      this.cachedIdentity = identity;
      return data;
    } catch (error) {
      this.logError('读取桌面卡片缓存失败', error as Object);
      return null;
    }
  }

  private loadCachedDataSync(
    context: common.Context,
    identity: string,
  ): RcodexWidgetData | null {
    if (this.cachedData != null && this.cachedIdentity === identity) {
      return this.cachedData;
    }
    const store = this.preferencesSync(context);
    const storedIdentity = store.getSync(PREF_CARD_CONFIG_IDENTITY, '');
    if (storedIdentity !== identity) {
      return null;
    }
    const rawValue = store.getSync(PREF_CARD_CACHE, '');
    if (typeof rawValue !== 'string' || rawValue.length === 0) {
      return null;
    }
    try {
      const data = this.normalizeData(
        JSON.parse(rawValue) as RcodexWidgetDataPayload,
      );
      this.cachedData = data;
      this.cachedIdentity = identity;
      return data;
    } catch (error) {
      this.logError('同步读取桌面卡片缓存失败', error as Object);
      return null;
    }
  }

  private async persistCachedData(
    context: common.Context,
    data: RcodexWidgetData,
    identity: string,
  ): Promise<RcodexWidgetData> {
    const normalized = this.normalizeCompleteData(data);
    this.cachedData = normalized;
    this.cachedIdentity = identity;
    const store = await this.preferences(context);
    const serialized = JSON.stringify(normalized);
    const currentData = await store.get(PREF_CARD_CACHE, '');
    const currentIdentity = await store.get(PREF_CARD_CONFIG_IDENTITY, '');
    if (currentData !== serialized || currentIdentity !== identity) {
      await store.put(PREF_CARD_CACHE, serialized);
      await store.put(PREF_CARD_CONFIG_IDENTITY, identity);
      await store.flush();
    }
    return normalized;
  }

  private normalizeData(payload: RcodexWidgetDataPayload): RcodexWidgetData {
    return {
      gatewayName: this.clampText(
        payload.gatewayName ?? 'rCoding',
        MAX_GATEWAY_NAME_LENGTH,
      ),
      title: this.clampText(payload.title ?? '连接 Gateway', MAX_TITLE_LENGTH),
      status: this.clampText(payload.status ?? '未连接', 24),
      activity: this.clampText(
        payload.activity ?? '打开 App 后选择可用 Gateway',
        MAX_ACTIVITY_LENGTH,
      ),
      runningCount: this.safeCount(payload.runningCount),
      waitingApprovalCount: this.safeCount(payload.waitingApprovalCount),
      pendingInputCount: this.safeCount(payload.pendingInputCount),
      updatedAt: this.clampText(payload.updatedAt ?? '', 16),
      connected: payload.connected === true,
      message: this.clampText(payload.message ?? '等待同步', 32),
    };
  }

  private normalizeCompleteData(data: RcodexWidgetData): RcodexWidgetData {
    return {
      gatewayName: this.clampText(data.gatewayName, MAX_GATEWAY_NAME_LENGTH),
      title: this.clampText(data.title, MAX_TITLE_LENGTH),
      status: this.clampText(data.status, 24),
      activity: this.clampText(data.activity, MAX_ACTIVITY_LENGTH),
      runningCount: this.safeCount(data.runningCount),
      waitingApprovalCount: this.safeCount(data.waitingApprovalCount),
      pendingInputCount: this.safeCount(data.pendingInputCount),
      updatedAt: this.clampText(data.updatedAt, 16),
      connected: data.connected === true,
      message: this.clampText(data.message, 32),
    };
  }

  private async loadFormIds(context: common.Context): Promise<string[]> {
    const store = await this.preferences(context);
    const rawValue = await store.get(PREF_FORM_IDS, '[]');
    if (typeof rawValue !== 'string' || rawValue.length === 0) {
      return [];
    }
    try {
      const parsed = JSON.parse(rawValue) as string[];
      if (!Array.isArray(parsed)) {
        return [];
      }
      const formIds: string[] = [];
      for (let index = 0; index < parsed.length; index++) {
        const normalized = this.normalizeFormId(parsed[index]);
        if (normalized.length > 0 && formIds.indexOf(normalized) < 0) {
          formIds.push(normalized);
        }
        if (formIds.length >= MAX_FORM_IDS) {
          break;
        }
      }
      return formIds;
    } catch (error) {
      this.logError('读取桌面卡片 ID 列表失败', error as Object);
      return [];
    }
  }

  private async saveFormIds(
    context: common.Context,
    formIds: string[],
  ): Promise<void> {
    const nextIds: string[] = [];
    for (let index = 0; index < formIds.length; index++) {
      const normalized = this.normalizeFormId(formIds[index]);
      if (normalized.length > 0 && nextIds.indexOf(normalized) < 0) {
        nextIds.push(normalized);
      }
      if (nextIds.length >= MAX_FORM_IDS) {
        break;
      }
    }
    const store = await this.preferences(context);
    await store.put(PREF_FORM_IDS, JSON.stringify(nextIds));
    await store.flush();
  }

  private async preferences(
    context: common.Context,
  ): Promise<preferences.Preferences> {
    if (this.preferenceStore == null) {
      this.preferenceStore = await preferences.getPreferences(
        context.getApplicationContext(),
        PREFERENCES_NAME,
      );
    }
    return this.preferenceStore;
  }

  private preferencesSync(context: common.Context): preferences.Preferences {
    if (this.preferenceStore == null) {
      this.preferenceStore = preferences.getPreferencesSync(
        context.getApplicationContext(),
        { name: PREFERENCES_NAME },
      );
    }
    return this.preferenceStore;
  }

  private normalizeFormId(formId: string): string {
    return formId.trim().substring(0, 64);
  }

  private configIdentity(config: BackgroundGuardAuthConfig): string {
    // 卡片缓存只保存配置指纹，不落 Token；空间切换时用它隔离旧摘要。
    const md = cryptoFramework.createMd('SHA256');
    const encoder = new util.TextEncoder();
    md.updateSync({ data: encoder.encodeInto(config.identity()) });
    const digest = md.digestSync().data;
    let result = '';
    for (let index = 0; index < digest.length; index++) {
      result += digest[index].toString(16).padStart(2, '0');
    }
    return result;
  }

  private safeCount(value: number | undefined): number {
    if (value == null || value <= 0) {
      return 0;
    }
    return Math.floor(value);
  }

  private presentationState(data: RcodexWidgetData): string {
    if (!data.connected) {
      return 'offline';
    }
    if (data.waitingApprovalCount > 0 || data.pendingInputCount > 0) {
      return 'pending';
    }
    if (data.runningCount > 0) {
      return 'running';
    }
    return 'idle';
  }

  private clampText(value: string, maxLength: number): string {
    const normalized = value.replace(/\s+/g, ' ').trim();
    if (normalized.length <= maxLength) {
      return normalized;
    }
    return `${normalized.substring(0, Math.max(0, maxLength - 3))}...`;
  }

  private formatUpdatedAt(timestamp: string): string {
    const millis = Date.parse(timestamp);
    const date = isNaN(millis) ? new Date() : new Date(millis);
    return `${this.pad2(date.getHours())}:${this.pad2(date.getMinutes())}`;
  }

  private pad2(value: number): string {
    return value < 10 ? `0${value}` : `${value}`;
  }

  private logError(message: string, error: Object): void {
    const businessError = error as BusinessError;
    Log.e(
      TAG,
      `${message}，code=${businessError.code}, message=${businessError.message}`,
    );
  }
}
