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
import RcodexWidgetUpdater from '../widget/RcodexWidgetUpdater';

const CHANNEL_NAME = 'rcodex/widget';
const TAG = 'RcodexWidgetPlugin';

export default class RcodexWidgetPlugin
  implements FlutterPlugin, AbilityAware, MethodCallHandler {
  private channel: MethodChannel | null = null;
  private abilityContext: common.UIAbilityContext | null = null;
  private readonly updater = RcodexWidgetUpdater.getInstance();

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
  }

  onDetachedFromAbility(): void {
    this.abilityContext = null;
  }

  onMethodCall(call: MethodCall, result: MethodResult): void {
    switch (call.method) {
      case 'refreshWidgets':
        this.refreshWidgets(result);
        break;
      default:
        result.notImplemented();
        break;
    }
  }

  private refreshWidgets(result: MethodResult): void {
    this.refreshWidgetsAsync(result);
  }

  private async refreshWidgetsAsync(result: MethodResult): Promise<void> {
    if (this.abilityContext == null) {
      result.error('WIDGET_UNAVAILABLE', 'UIAbilityContext 未就绪', null);
      return;
    }

    try {
      const updated = await this.updater.refreshAll(this.abilityContext);
      result.success(updated);
    } catch (error) {
      const businessError = error as BusinessError;
      result.error(
        'WIDGET_REFRESH_FAILED',
        businessError.message ?? '鸿蒙桌面卡片刷新失败',
        businessError.code ?? null,
      );
    }
  }
}
