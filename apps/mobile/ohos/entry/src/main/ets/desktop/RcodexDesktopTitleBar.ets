import { common } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { FlutterManager } from '@ohos/flutter_ohos';
import {
  DESKTOP_ACTION_EVENT,
  DESKTOP_NAMESPACE_KEY,
  DESKTOP_PET_VISIBLE_KEY,
  DESKTOP_TOOL_OPEN_KEY,
  DESKTOP_USER_INITIALS_KEY,
  DesktopAction,
  DesktopTitleInsets,
  integrateWindowTitle,
} from './DesktopWindowContract';

const TAG = 'RcodexDesktopTitleBar';

@Component
export struct RcodexDesktopTitleBar {
  @StorageLink(DESKTOP_NAMESPACE_KEY) namespace: string = '';
  @StorageLink(DESKTOP_PET_VISIBLE_KEY) petVisible: boolean = false;
  @StorageLink(DESKTOP_TOOL_OPEN_KEY) toolOpen: boolean = false;
  @StorageLink(DESKTOP_USER_INITIALS_KEY) userInitials: string = 'rC';
  @State controlsInset: number = 0;
  @State barHeight: number = 40;
  private mainWindow?: window.Window;
  private attemptedRetry: boolean = false;
  private context = getContext(this) as common.UIAbilityContext;
  private readonly onButtonRectChanged = (rect: window.TitleButtonRect): void => {
    const insets = DesktopTitleInsets.fromRect(rect);
    if (insets === undefined) return;
    if (this.controlsInset > 0) {
      this.applyInsets(insets);
    } else if (!this.attemptedRetry && this.mainWindow !== undefined) {
      // 初次布局前可能还取不到三键尺寸；系统报告有效区域后补试一次。
      this.attemptedRetry = true;
      this.integrate(this.mainWindow);
    }
  };

  aboutToDisappear(): void {
    const mainWindow = this.mainWindow;
    this.mainWindow = undefined;
    if (mainWindow === undefined) {
      return;
    }
    try {
      mainWindow.off('windowTitleButtonRectChange', this.onButtonRectChanged);
      mainWindow.setWindowDecorVisible(true);
    } catch (_) {
      // 页面销毁时窗口可能已由系统回收。
    }
  }

  private attach(): void {
    if (this.mainWindow !== undefined) {
      return;
    }
    try {
      const manager = FlutterManager.getInstance();
      const mainWindow = manager.getWindowStage(manager.getUIAbility(this.context)).getMainWindowSync();
      mainWindow.on('windowTitleButtonRectChange', this.onButtonRectChanged);
      this.mainWindow = mainWindow;
      this.integrate(mainWindow);
    } catch (_) {
      hilog.warn(0x0000, TAG, 'Window title region unavailable');
    }
  }

  private integrate(mainWindow: window.Window): void {
    try {
      const insets = integrateWindowTitle(mainWindow);
      if (insets !== undefined) this.applyInsets(insets);
    } catch (_) {
      hilog.warn(0x0000, TAG, 'Could not restore system title bar');
    }
  }

  private applyInsets(insets: DesktopTitleInsets): void {
    this.controlsInset = insets.right;
    this.barHeight = insets.height;
  }

  private dispatch(action: DesktopAction): void {
    if (this.toolOpen) {
      return;
    }
    const requiresNamespace = action !== DesktopAction.Install &&
      action !== DesktopAction.AppUpdate &&
      action !== DesktopAction.Pet;
    if (!requiresNamespace || this.namespace.length > 0) {
      this.context.eventHub.emit(DESKTOP_ACTION_EVENT, action);
    }
  }

  private toggleMaximize(): void {
    const mainWindow = this.mainWindow;
    if (mainWindow === undefined || this.controlsInset === 0) {
      return;
    }
    try {
      const status = mainWindow.getWindowStatus();
      const operation = status === window.WindowStatusType.MAXIMIZE
        ? mainWindow.recover()
        : mainWindow.maximize(window.MaximizePresentation.FOLLOW_APP_IMMERSIVE_SETTING);
      operation.catch(() => {});
    } catch (_) {
    }
  }

  @Builder
  private accountButton() {
    Button({ type: ButtonType.Normal }) {
      Text(this.userInitials)
        .fontSize(11)
        .fontWeight(FontWeight.Medium)
        .fontColor($r('sys.color.ohos_id_color_primary'))
    }
    .width(28)
    .height(28)
    .padding(0)
    .margin({ left: 10, right: 6 })
    .borderRadius(14)
    .backgroundColor($r('sys.color.ohos_id_color_component_normal'))
    .hoverEffect(HoverEffect.Highlight)
    .accessibilityText($r('app.string.desktop_account'))
    .bindTips($r('app.string.desktop_account'))
    .opacity(this.toolOpen ? 0.4 : 1)
    .enabled(!this.toolOpen)
    .bindMenu([
      {
        value: $r('app.string.desktop_refresh'),
        action: () => this.dispatch(DesktopAction.Refresh),
      },
      {
        value: $r('app.string.desktop_gateway'),
        action: () => this.dispatch(DesktopAction.Gateway),
      },
      {
        value: $r('app.string.desktop_install'),
        action: () => this.dispatch(DesktopAction.Install),
      },
      {
        value: $r('app.string.desktop_settings'),
        action: () => this.dispatch(DesktopAction.Settings),
      },
      {
        value: this.petVisible
          ? $r('app.string.desktop_pet_hide')
          : $r('app.string.desktop_pet'),
        action: () => this.dispatch(DesktopAction.Pet),
      },
      {
        value: $r('app.string.desktop_logout'),
        action: () => this.dispatch(DesktopAction.Logout),
      },
    ])
  }

  build() {
    Row({ space: 0 }) {
      Row({ space: 8 }) {
        if (this.controlsInset > 0) {
          Image($r('app.media.icon')).width(18).height(18).draggable(false)
          Text(this.namespace.length > 0 ? `rCoding · ${this.namespace}` : 'rCoding')
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor($r('sys.color.ohos_id_color_primary'))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
      }
      .height('100%')
      .constraintSize({ minWidth: 0, maxWidth: 260 })
      .onTouch((event: TouchEvent) => {
        if (event.type === TouchType.Down && this.controlsInset > 0) {
          // 系统要求在原生按下事件内启动拖动，不能经 Flutter 异步转发。
          this.mainWindow?.startMoving().catch(() => {});
        }
      })
      .gesture(TapGesture({ count: 2 }).onAction(() => this.toggleMaximize()))

      this.accountButton()
      Blank()
        .layoutWeight(1)
        .height('100%')
        .onTouch((event: TouchEvent) => {
          if (event.type === TouchType.Down && this.controlsInset > 0) {
            this.mainWindow?.startMoving().catch(() => {});
          }
        })
        .gesture(TapGesture({ count: 2 }).onAction(() => this.toggleMaximize()))
    }
    .width('100%')
    .height(this.barHeight)
    .padding({ left: 16, right: this.controlsInset > 0 ? this.controlsInset : 10 })
    .backgroundColor($r('sys.color.ohos_id_color_background'))
    .border({ width: { bottom: 1 }, color: $r('sys.color.ohos_id_color_list_separator') })
    .onAppear(() => this.attach())
  }
}
