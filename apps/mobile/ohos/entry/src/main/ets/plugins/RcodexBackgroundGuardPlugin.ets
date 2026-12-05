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
import RcodexBackgroundGuardController from './RcodexBackgroundGuardController';

const CHANNEL_NAME = 'rcodex/background_guard';
const TAG = 'RcodexBackgroundGuardPlugin';

export default class RcodexBackgroundGuardPlugin
  implements FlutterPlugin, AbilityAware, MethodCallHandler {
  private channel: MethodChannel | null = null;
  private abilityContext: common.UIAbilityContext | null = null;
  private readonly controller = RcodexBackgroundGuardController.getInstance();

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
    this.controller.onAbilityForeground(this.abilityContext);
  }

  onDetachedFromAbility(): void {
    this.abilityContext = null;
  }

  onMethodCall(call: MethodCall, result: MethodResult): void {
    if (this.abilityContext == null) {
      result.error('BACKGROUND_GUARD_UNAVAILABLE', 'UIAbilityContext 未就绪', null);
      return;
    }

    switch (call.method) {
      case 'getStatus':
        this.replyStatus(this.controller.getStatus(), result);
        break;
      case 'start':
        this.replyStatus(this.controller.start(), result);
        break;
      case 'stop':
        this.replyStatus(this.controller.stop(), result);
        break;
      default:
        result.notImplemented();
        break;
    }
  }

  private replyStatus(
    operation: Promise<Map<string, Object>>,
    result: MethodResult,
  ): void {
    operation.then((status: Map<string, Object>) => {
      result.success(status);
    }).catch((error: Object) => {
      const businessError = error as BusinessError;
      result.error(
        'BACKGROUND_GUARD_FAILED',
        businessError.message ?? '鸿蒙后台守候操作失败',
        businessError.code ?? null,
      );
    });
  }
}
