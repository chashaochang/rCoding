import { common } from '@kit.AbilityKit';
import { deviceInfo } from '@kit.BasicServicesKit';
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
import {
  DESKTOP_APP_UPDATE_KEY,
  DESKTOP_ACTION_EVENT,
  DESKTOP_CAN_GO_BACK_KEY,
  DESKTOP_CAN_GO_FORWARD_KEY,
  DESKTOP_NAMESPACE_KEY,
  DESKTOP_PET_ACTION_EVENT,
  DESKTOP_PET_STATE_KEY,
  DESKTOP_PET_TITLE_KEY,
  DESKTOP_PET_UNREAD_COUNT_KEY,
  DESKTOP_PET_VISIBLE_KEY,
  DESKTOP_TOOL_OPEN_KEY,
  DESKTOP_USER_INITIALS_KEY,
  DESKTOP_WINDOW_CHANNEL,
  DesktopAction,
} from '../desktop/DesktopWindowContract';
import RcodexDesktopPetWindowController from '../desktop/RcodexDesktopPetWindowController';

export default class RcodexDesktopWindowPlugin implements FlutterPlugin, AbilityAware, MethodCallHandler {
  private channel?: MethodChannel;
  private context?: common.UIAbilityContext;
  private petController?: RcodexDesktopPetWindowController;
  private readonly isDesktop: boolean = deviceInfo.deviceType === '2in1';
  private readonly dispatch = (action: string): void => {
    if (action === DesktopAction.Pet) {
      if (this.isDesktop) {
        this.petController?.toggle().catch((error: Error) => this.reportPetError(error));
      }
      return;
    }
    if (action === DesktopAction.Back ||
      action === DesktopAction.Forward ||
      action === DesktopAction.Refresh ||
      action === DesktopAction.Gateway ||
      action === DesktopAction.Install ||
      action === DesktopAction.AppUpdate ||
      action === DesktopAction.Settings ||
      action === DesktopAction.Logout) {
      this.channel?.invokeMethod(action, null);
    }
  };
  private readonly dispatchPetAction = (action: string): void => {
    if (action === 'hide') {
      this.petController?.hide().catch((error: Error) => this.reportPetError(error));
      return;
    }
    if (action === 'open' || action === 'clicked') {
      this.petController?.focusMainWindow().finally(() => {
        this.channel?.invokeMethod('petClicked', null);
      });
    }
  };

  private reportPetError(error: Error): void {
    this.channel?.invokeMethod('petError', {
      message: error.message || 'Unable to show the desktop pet',
    });
  }

  getUniqueClassName(): string {
    return 'RcodexDesktopWindowPlugin';
  }

  onAttachedToEngine(binding: FlutterPluginBinding): void {
    this.channel = new MethodChannel(binding.getBinaryMessenger(), DESKTOP_WINDOW_CHANNEL);
    this.channel.setMethodCallHandler(this);
  }

  onDetachedFromEngine(_binding: FlutterPluginBinding): void {
    this.channel?.setMethodCallHandler(null);
    this.channel = undefined;
  }

  onAttachedToAbility(binding: AbilityPluginBinding): void {
    this.context = binding.getAbility().context;
    this.context.eventHub.on(DESKTOP_ACTION_EVENT, this.dispatch);
    this.context.eventHub.on(DESKTOP_PET_ACTION_EVENT, this.dispatchPetAction);
    AppStorage.setOrCreate(DESKTOP_CAN_GO_BACK_KEY, false);
    AppStorage.setOrCreate(DESKTOP_CAN_GO_FORWARD_KEY, false);
    AppStorage.setOrCreate(DESKTOP_APP_UPDATE_KEY, false);
    AppStorage.setOrCreate(DESKTOP_USER_INITIALS_KEY, 'rC');
    AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, false);
    AppStorage.setOrCreate(DESKTOP_PET_STATE_KEY, 'idle');
    AppStorage.setOrCreate(DESKTOP_PET_TITLE_KEY, '');
    AppStorage.setOrCreate(DESKTOP_PET_UNREAD_COUNT_KEY, 0);
    if (this.isDesktop) {
      this.petController = new RcodexDesktopPetWindowController(this.context);
      this.petController.restoreVisibility().catch((error: Error) => this.reportPetError(error));
    }
  }

  onDetachedFromAbility(): void {
    this.context?.eventHub.off(DESKTOP_ACTION_EVENT, this.dispatch);
    this.context?.eventHub.off(DESKTOP_PET_ACTION_EVENT, this.dispatchPetAction);
    this.petController?.destroy().catch(() => {});
    this.petController = undefined;
    this.context = undefined;
    AppStorage.setOrCreate(DESKTOP_NAMESPACE_KEY, '');
    AppStorage.setOrCreate(DESKTOP_TOOL_OPEN_KEY, false);
    AppStorage.setOrCreate(DESKTOP_CAN_GO_BACK_KEY, false);
    AppStorage.setOrCreate(DESKTOP_CAN_GO_FORWARD_KEY, false);
    AppStorage.setOrCreate(DESKTOP_APP_UPDATE_KEY, false);
    AppStorage.setOrCreate(DESKTOP_USER_INITIALS_KEY, 'rC');
    AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, false);
    AppStorage.setOrCreate(DESKTOP_PET_STATE_KEY, 'idle');
    AppStorage.setOrCreate(DESKTOP_PET_TITLE_KEY, '');
    AppStorage.setOrCreate(DESKTOP_PET_UNREAD_COUNT_KEY, 0);
  }

  onMethodCall(call: MethodCall, result: MethodResult): void {
    switch (call.method) {
      case 'setToolbarState': {
        const namespace: string = call.argument('namespace');
        AppStorage.setOrCreate(DESKTOP_NAMESPACE_KEY, typeof namespace === 'string' ? namespace.substring(0, 160) : '');
        AppStorage.setOrCreate(DESKTOP_TOOL_OPEN_KEY, call.argument('toolOpen') === true);
        AppStorage.setOrCreate(DESKTOP_CAN_GO_BACK_KEY, call.argument('canGoBack') === true);
        AppStorage.setOrCreate(DESKTOP_CAN_GO_FORWARD_KEY, call.argument('canGoForward') === true);
        AppStorage.setOrCreate(DESKTOP_APP_UPDATE_KEY, call.argument('appUpdateAvailable') === true);
        const petState: string = call.argument('petState');
        this.petController?.setState(typeof petState === 'string' ? petState : 'idle');
        const petTitle: string = call.argument('petTitle');
        AppStorage.setOrCreate(
          DESKTOP_PET_TITLE_KEY,
          typeof petTitle === 'string' ? petTitle.substring(0, 120) : '',
        );
        const petUnreadCount: number = call.argument('petUnreadCount');
        AppStorage.setOrCreate(
          DESKTOP_PET_UNREAD_COUNT_KEY,
          typeof petUnreadCount === 'number' && Number.isFinite(petUnreadCount)
            ? Math.max(0, Math.min(9999, Math.floor(petUnreadCount)))
            : 0,
        );
        const initials: string = call.argument('userInitials');
        AppStorage.setOrCreate(
          DESKTOP_USER_INITIALS_KEY,
          typeof initials === 'string' && initials.length > 0 ? initials.substring(0, 2) : 'rC',
        );
        result.success(null);
        return;
      }
      case 'showPet':
        if (this.isDesktop) {
          this.petController?.show().catch((error: Error) => this.reportPetError(error));
        }
        result.success(null);
        return;
      case 'hidePet':
        if (this.isDesktop) {
          this.petController?.hide().catch((error: Error) => this.reportPetError(error));
        }
        result.success(null);
        return;
      case 'togglePet':
        if (this.isDesktop) {
          this.petController?.toggle().catch((error: Error) => this.reportPetError(error));
        }
        result.success(null);
        return;
      case 'setPetState': {
        const petState: string = call.argument('state');
        if (this.isDesktop) {
          this.petController?.setState(typeof petState === 'string' ? petState : 'idle');
        }
        result.success(null);
        return;
      }
      default:
        result.notImplemented();
    }
  }
}
