import { common } from '@kit.AbilityKit';
import {
  AbilityAware,
  AbilityPluginBinding,
  FlutterPlugin,
  FlutterPluginBinding,
} from '@ohos/flutter_ohos';
import window from '@ohos.window';
import {
  IsEnabledMessage,
  ToggleMessage,
  WakelockApi,
} from './WakelockApi';

const PLUGIN_NAME = 'RcodexWakelockPlugin';

export default class WakelockPlugin extends WakelockApi
  implements FlutterPlugin, AbilityAware {
  private abilityContext: common.UIAbilityContext | null = null;

  getUniqueClassName(): string {
    return PLUGIN_NAME;
  }

  onAttachedToEngine(binding: FlutterPluginBinding): void {
    WakelockApi.setup(binding.getBinaryMessenger(), this);
  }

  onDetachedFromEngine(binding: FlutterPluginBinding): void {
    WakelockApi.setup(binding.getBinaryMessenger(), null);
  }

  onAttachedToAbility(binding: AbilityPluginBinding): void {
    this.abilityContext = binding.getAbility().context;
  }

  onDetachedFromAbility(): void {
    this.abilityContext = null;
  }

  async toggle(message: ToggleMessage): Promise<void> {
    const context = this.requireAbilityContext();
    const appWindow = await window.getLastWindow(context);
    await appWindow.setWindowKeepScreenOn(message.getEnable());
  }

  async isEnabled(): Promise<IsEnabledMessage> {
    const context = this.requireAbilityContext();
    const appWindow = await window.getLastWindow(context);
    return new IsEnabledMessage(appWindow.getWindowProperties().isKeepScreenOn);
  }

  private requireAbilityContext(): common.UIAbilityContext {
    if (this.abilityContext == null) {
      throw new Error('UIAbilityContext 未就绪');
    }
    return this.abilityContext;
  }
}
