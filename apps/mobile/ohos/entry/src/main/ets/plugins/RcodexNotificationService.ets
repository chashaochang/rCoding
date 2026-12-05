import { common, WantAgent, wantAgent } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { notificationManager } from '@kit.NotificationKit';
import { Log } from '@ohos/flutter_ohos';

const TAG = 'RcodexNotificationService';
const ENTRY_ABILITY_NAME = 'EntryAbility';
const PREVIEW_NOTIFICATION_ID = 4700;
const APPROVAL_NOTIFICATION_ID = 4701;
const COMPLETED_NOTIFICATION_ID = 4702;
const FAILED_NOTIFICATION_ID = 4703;

export default class RcodexNotificationService {
  private readonly context: common.UIAbilityContext;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  async isNotificationEnabled(): Promise<boolean> {
    try {
      return await notificationManager.isNotificationEnabled();
    } catch (error) {
      this.logBusinessError('查询通知权限失败', error);
      return false;
    }
  }

  async ensureNotificationEnabled(): Promise<boolean> {
    if (await this.isNotificationEnabled()) {
      return true;
    }

    try {
      await notificationManager.requestEnableNotification(this.context);
    } catch (error) {
      // 用户拒绝时系统会返回 1600004；这里统一回查真实状态交给 Flutter 展示。
      this.logBusinessError('申请通知权限失败', error);
    }
    return this.isNotificationEnabled();
  }

  async publishPreview(cueType: string): Promise<void> {
    const body = this.previewBody(cueType);
    await this.publishNotification(
      PREVIEW_NOTIFICATION_ID,
      cueType,
      'rCoding 通知测试',
      body,
    );
  }

  async publishCueNotification(
    cueType: string,
    title: string,
    body: string,
  ): Promise<void> {
    await this.publishNotification(
      this.notificationId(cueType),
      cueType,
      title,
      body,
    );
  }

  private async publishNotification(
    id: number,
    cueType: string,
    title: string,
    body: string,
  ): Promise<void> {
    if (!await this.isNotificationEnabled()) {
      throw new Error('通知权限未开启');
    }

    const notificationWantAgent = await this.createWantAgent(id, cueType);
    const request: notificationManager.NotificationRequest = {
      id: id,
      content: {
        notificationContentType:
          notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: {
          title: title,
          text: body,
        },
      },
      notificationSlotType: notificationManager.SlotType.SOCIAL_COMMUNICATION,
      notificationFlags: {
        soundEnabled: 1,
        vibrationEnabled: 1,
      },
      wantAgent: notificationWantAgent,
      tapDismissed: true,
      isAlertOnce: false,
    };

    try {
      await notificationManager.publish(request);
      Log.i(TAG, `通知发布成功，id=${id}, type=${cueType}`);
    } catch (error) {
      this.logBusinessError('发布通知失败', error);
      const businessError = error as BusinessError;
      throw new Error(businessError.message ?? '发布通知失败');
    }
  }

  private async createWantAgent(
    requestCode: number,
    cueType: string,
  ): Promise<WantAgent> {
    const info: wantAgent.WantAgentInfo = {
      wants: [
        {
          bundleName: this.context.applicationInfo.name,
          abilityName: ENTRY_ABILITY_NAME,
          parameters: {
            rcodexNotificationType: cueType,
          },
        },
      ],
      actionType: wantAgent.OperationType.START_ABILITY,
      requestCode: requestCode,
      actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG],
    };
    try {
      return await wantAgent.getWantAgent(info);
    } catch (error) {
      this.logBusinessError('创建通知点击动作失败', error);
      const businessError = error as BusinessError;
      throw new Error(businessError.message ?? '创建通知点击动作失败');
    }
  }

  private notificationId(cueType: string): number {
    switch (cueType) {
      case 'approvalRequested':
        return APPROVAL_NOTIFICATION_ID;
      case 'sessionCompleted':
        return COMPLETED_NOTIFICATION_ID;
      case 'sessionFailed':
        return FAILED_NOTIFICATION_ID;
      default:
        return PREVIEW_NOTIFICATION_ID;
    }
  }

  private previewBody(cueType: string): string {
    switch (cueType) {
      case 'sessionCompleted':
        return '任务完成时会使用系统通知音提醒';
      case 'sessionFailed':
        return '任务失败时会使用系统通知音提醒';
      default:
        return '授权和回复请求会使用系统通知音提醒';
    }
  }

  private logBusinessError(message: string, error: Object): void {
    const businessError = error as BusinessError;
    Log.e(
      TAG,
      `${message}，code=${businessError.code}, message=${businessError.message}`,
    );
  }
}
