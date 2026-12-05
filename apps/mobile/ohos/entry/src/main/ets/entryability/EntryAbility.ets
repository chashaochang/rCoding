
import { FlutterAbility, FlutterEngine } from '@ohos/flutter_ohos';
import { Want, AbilityConstant } from '@kit.AbilityKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { AUTH_RETURN_URI } from '../install/HuaweiLoginCallback';
import { GeneratedPluginRegistrant } from '../plugins/GeneratedPluginRegistrant';
import RcodexBackgroundGuardController from '../plugins/RcodexBackgroundGuardController';
import RcodexBackgroundGuardPlugin from '../plugins/RcodexBackgroundGuardPlugin';
import RcodexDesktopWindowPlugin from '../plugins/RcodexDesktopWindowPlugin';
import RcodexImageGalleryPlugin from '../plugins/RcodexImageGalleryPlugin';
import RcodexHarmonyFileOpenPlugin from '../plugins/RcodexHarmonyFileOpenPlugin';
import RcodexHarmonyInstallPlugin from '../plugins/RcodexHarmonyInstallPlugin';
import RcodexSessionFilePlugin from '../plugins/RcodexSessionFilePlugin';
import RcodexSoundCuePlugin from '../plugins/RcodexSoundCuePlugin';
import RcodexWidgetPlugin from '../plugins/RcodexWidgetPlugin';
import WakelockPlugin from '../plugins/wakelock/WakelockPlugin';

export default class EntryAbility extends FlutterAbility {
  private readonly isDesktop: boolean = deviceInfo.deviceType === '2in1';
  private readonly fileOpen = new RcodexHarmonyFileOpenPlugin();

  onCreate(want: Want, launchParams: AbilityConstant.LaunchParam): void {
    this.fileOpen.acceptWant(want);
    super.onCreate(want, launchParams);
  }

  getDartEntrypointFunctionName(): string {
    // 设备类型由系统决定，不从窗口尺寸或外部启动参数推断。
    return this.isDesktop ? 'harmonyDesktopMain' : 'main';
  }

  configureFlutterEngine(flutterEngine: FlutterEngine) {
    super.configureFlutterEngine(flutterEngine)
    GeneratedPluginRegistrant.registerWith(flutterEngine)
    flutterEngine.getPlugins()?.add(new RcodexBackgroundGuardPlugin())
    flutterEngine.getPlugins()?.add(new RcodexImageGalleryPlugin())
    // 手机与鸿蒙电脑注册同一完整安装器，共用授权、签名与本机安装链路。
    if (this.isDesktop) {
      flutterEngine.getPlugins()?.add(new RcodexDesktopWindowPlugin())
    }
    flutterEngine.getPlugins()?.add(this.fileOpen)
    flutterEngine.getPlugins()?.add(new RcodexHarmonyInstallPlugin())
    flutterEngine.getPlugins()?.add(new RcodexSessionFilePlugin())
    flutterEngine.getPlugins()?.add(new RcodexSoundCuePlugin())
    flutterEngine.getPlugins()?.add(new RcodexWidgetPlugin())
    flutterEngine.getPlugins()?.add(new WakelockPlugin())
  }

  onForeground(): void {
    super.onForeground()
    RcodexBackgroundGuardController.getInstance().onAbilityForeground(
      this.context,
    )
  }

  onNewWant(want: Want, launchParams: AbilityConstant.LaunchParam): void {
    // 浏览器返回只恢复当前安装页，不向 Flutter 注入未注册路由，也不从链接接收凭据。
    if (want.uri === AUTH_RETURN_URI || want.uri === 'rcodex://harmony-install/authorization') return;
    if (this.fileOpen.acceptWant(want)) return;
    super.onNewWant(want, launchParams);
  }
}
