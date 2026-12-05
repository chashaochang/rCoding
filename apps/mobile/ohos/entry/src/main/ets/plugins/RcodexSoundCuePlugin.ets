import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import {
  AbilityAware,
  AbilityPluginBinding,
  FlutterPlugin,
  FlutterPluginBinding,
  MethodCall,
  MethodCallHandler,
  MethodChannel,
  MethodResult,
} from '@ohos/flutter_ohos';
import RcodexLiveViewCapability, {
  RcodexLiveViewStatus,
} from './RcodexLiveViewCapability';
import RcodexNotificationService from './RcodexNotificationService';

const CHANNEL_NAME = 'rcodex/sound_cue';
const TAG = 'RcodexSoundCuePlugin';

export default class RcodexSoundCuePlugin
  implements FlutterPlugin, AbilityAware, MethodCallHandler {
  private channel: MethodChannel | null = null;
  private abilityContext: common.UIAbilityContext | null = null;
  private readonly liveViewCapability = new RcodexLiveViewCapability();

  getUniqueClassName(): string {
    return TAG;
  }

  onAttachedToEngine(binding: FlutterPluginBinding): void {
    this.channel = new MethodChannel(
      binding.getBinaryMessenger(),
      CHANNEL_NAME,
    );
    this.channel.setMethodCallHandler(this);
  }

  onDetachedFromEngine(_binding: FlutterPluginBinding): void {
    if (this.channel != null) {
      this.channel.setMethodCallHandler(null);
      this.channel = null;
    }
  }

  onAttachedToAbility(binding: AbilityPluginBinding): void {
    this.abilityContext = binding.getAbility().context;
    this.liveViewCapability.query();
  }

  onDetachedFromAbility(): void {
    this.abilityContext = null;
  }

  onMethodCall(call: MethodCall, result: MethodResult): void {
    switch (call.method) {
      case 'ensureNotificationPermission':
        this.ensureNotificationPermission(result);
        break;
      case 'getNotificationPermissionStatus':
        this.getNotificationPermissionStatus(result);
        break;
      case 'playCue':
        this.playCue(call, result);
        break;
      case 'showCueNotification':
        this.showCueNotification(call, result);
        break;
      case 'getXiaomiFocusDiagnostics':
        result.success(this.emptyXiaomiDiagnostics());
        break;
      case 'getLiveViewDiagnostics':
        this.getLiveViewDiagnostics(result);
        break;
      default:
        result.notImplemented();
        break;
    }
  }

  private ensureNotificationPermission(result: MethodResult): void {
    this.ensureNotificationPermissionAsync(result);
  }

  private async ensureNotificationPermissionAsync(
    result: MethodResult,
  ): Promise<void> {
    try {
      const service = this.notificationService();
      const granted = await service.ensureNotificationEnabled();
      result.success(this.permissionStatus(granted));
    } catch (error) {
      this.replyError(result, 'NOTIFICATION_PERMISSION_FAILED', error);
    }
  }

  private getNotificationPermissionStatus(result: MethodResult): void {
    this.getNotificationPermissionStatusAsync(result);
  }

  private async getNotificationPermissionStatusAsync(
    result: MethodResult,
  ): Promise<void> {
    try {
      const granted = await this.notificationService().isNotificationEnabled();
      result.success(this.permissionStatus(granted));
    } catch (error) {
      this.replyError(result, 'NOTIFICATION_STATUS_FAILED', error);
    }
  }

  private playCue(call: MethodCall, result: MethodResult): void {
    this.playCueAsync(call, result);
  }

  private async playCueAsync(
    call: MethodCall,
    result: MethodResult,
  ): Promise<void> {
    try {
      const cueType = this.stringArgument(call, 'type');
      await this.notificationService().publishPreview(cueType);
      result.success(true);
    } catch (error) {
      this.replyError(result, 'PLAY_CUE_FAILED', error);
    }
  }

  private showCueNotification(call: MethodCall, result: MethodResult): void {
    this.showCueNotificationAsync(call, result);
  }

  private async showCueNotificationAsync(
    call: MethodCall,
    result: MethodResult,
  ): Promise<void> {
    try {
      const cueType = this.stringArgument(call, 'type');
      const title = this.stringArgument(call, 'title');
      const body = this.stringArgument(call, 'body');
      if (title.length === 0 || body.length === 0) {
        result.error(
          'INVALID_NOTIFICATION_CONTENT',
          '通知标题和正文不能为空',
          null,
        );
        return;
      }

      await this.notificationService().publishCueNotification(
        cueType,
        title,
        body,
      );
      result.success(true);
    } catch (error) {
      this.replyError(result, 'SHOW_NOTIFICATION_FAILED', error);
    }
  }

  private notificationService(): RcodexNotificationService {
    if (this.abilityContext == null) {
      throw new Error('UIAbilityContext 未就绪');
    }
    return new RcodexNotificationService(this.abilityContext);
  }

  private stringArgument(call: MethodCall, key: string): string {
    try {
      const value: string = call.argument(key);
      return value ?? '';
    } catch (_) {
      return '';
    }
  }

  private permissionStatus(granted: boolean): Map<string, Object> {
    const status = new Map<string, Object>();
    status.set('required', true);
    status.set('granted', granted);
    return status;
  }

  private emptyXiaomiDiagnostics(): Map<string, Object> {
    const diagnostics = new Map<string, Object>();
    diagnostics.set('protocol', 0);
    diagnostics.set('canShowFocus', false);
    diagnostics.set('canUseFocus', false);
    diagnostics.set('sampleParam', '');
    return diagnostics;
  }

  private getLiveViewDiagnostics(result: MethodResult): void {
    this.getLiveViewDiagnosticsAsync(result);
  }

  private async getLiveViewDiagnosticsAsync(
    result: MethodResult,
  ): Promise<void> {
    const status: RcodexLiveViewStatus = await this.liveViewCapability.query();
    result.success(this.liveViewCapability.toMap(status));
  }

  private replyError(
    result: MethodResult,
    errorCode: string,
    error: Object,
  ): void {
    const businessError = error as BusinessError;
    const message = businessError.message ?? '鸿蒙通知操作失败';
    result.error(errorCode, message, businessError.code ?? null);
  }
}
