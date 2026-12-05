import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { window } from '@kit.ArkUI';
import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  DESKTOP_PET_PAGE,
  DESKTOP_PET_STATE_KEY,
  DESKTOP_PET_VISIBLE_KEY,
  DESKTOP_PET_WINDOW_NAME,
  DESKTOP_PET_WINDOW_HEIGHT,
  DESKTOP_PET_WINDOW_WIDTH,
  DesktopPetState,
} from './DesktopWindowContract';

const TAG = 'RcodexDesktopPetWindow';
const PREFERENCES_NAME = 'RcodexDesktopPetPreferences';
const PET_POSITION_X_KEY = 'positionX';
const PET_POSITION_Y_KEY = 'positionY';
const PET_VISIBLE_KEY = 'visible';
const DEFAULT_POSITION_X = 96;
const DEFAULT_POSITION_Y = 152;
const MAX_STORED_COORDINATE = 100000;

interface PetPosition {
  x: number;
  y: number;
}

/**
 * 管理桌面宠物的独立浮窗。
 *
 * TYPE_FLOAT 是鸿蒙 PC 上脱离主窗口进入桌面坐标系的能力。应用子窗口只能
 * 覆盖主窗口，因此不能作为桌面宠物的降级实现，否则用户看到的仍然是页面浮层。
 */
export default class RcodexDesktopPetWindowController {
  private readonly context: common.UIAbilityContext;
  private petWindow?: window.Window;
  private usesGlobalRectEvent: boolean = false;
  private preferencesStore?: preferences.Preferences;
  private creating?: Promise<void>;
  private saveTimer: number = 0;
  private pendingPosition?: PetPosition;

  private readonly onRectChange = (change: window.RectChangeOptions): void => {
    const rect = change.rect;
    if (!Number.isFinite(rect.left) || !Number.isFinite(rect.top)) {
      return;
    }
    this.pendingPosition = {
      // 保留负坐标，支持把宠物拖到主屏左侧或上方的扩展屏。
      x: Math.round(rect.left),
      y: Math.round(rect.top),
    };
    if (this.saveTimer > 0) {
      clearTimeout(this.saveTimer);
    }
    // 拖动期间窗口事件可能高频触发，只在停顿 500ms 后写一次偏好。
    this.saveTimer = setTimeout(() => {
      this.saveTimer = 0;
      this.flushPendingPosition().catch(() => {});
    }, 500);
  };

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  async show(): Promise<void> {
    if (this.creating !== undefined) {
      return this.creating;
    }
    const task = this.showInternal();
    this.creating = task;
    try {
      await task;
    } finally {
      if (this.creating === task) {
        this.creating = undefined;
      }
    }
  }

  async restoreVisibility(): Promise<void> {
    try {
      const store = await this.getPreferences();
      if (store.getSync(PET_VISIBLE_KEY, false) === true) {
        await this.show();
      } else {
        AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, false);
      }
    } catch (_) {
      // 首次安装默认关闭，偏好读取失败不能意外弹出浮窗。
      AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, false);
    }
  }

  async hide(): Promise<void> {
    AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, false);
    await this.saveVisibility(false);
    const petWindow = this.petWindow;
    if (petWindow === undefined) {
      return;
    }
    try {
      // 浮窗没有 hideWindow；minimize 对浮窗的语义是隐藏，之后可用 showWindow 恢复。
      await petWindow.minimize();
    } catch (_) {
      // 窗口已经被系统回收时，隐藏失败不影响主窗口。
    }
  }

  async toggle(): Promise<void> {
    const visible: boolean | undefined =
      AppStorage.get(DESKTOP_PET_VISIBLE_KEY) as boolean | undefined;
    if (visible === true) {
      await this.hide();
    } else {
      await this.show();
    }
  }

  /** 从桌面宠物唤回主窗口，再由 Flutter 聚焦当前会话输入框。 */
  async focusMainWindow(): Promise<void> {
    const petWindow = this.petWindow;
    if (petWindow === undefined) {
      return;
    }
    try {
      await petWindow.restoreMainWindow();
    } catch (_) {
      // 主窗口已在前台或 Ability 正在退出时忽略恢复失败。
    }
  }

  setState(value: string): void {
    const state = value === DesktopPetState.Offline ||
      value === DesktopPetState.Working ||
      value === DesktopPetState.NeedsInput ||
      value === DesktopPetState.Ready ||
      value === DesktopPetState.Blocked
      ? value
      : DesktopPetState.Idle;
    AppStorage.setOrCreate(DESKTOP_PET_STATE_KEY, state);
  }

  async destroy(): Promise<void> {
    if (this.saveTimer > 0) {
      clearTimeout(this.saveTimer);
      this.saveTimer = 0;
    }
    await this.flushPendingPosition();
    const petWindow = this.petWindow;
    this.petWindow = undefined;
    AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, false);
    if (petWindow === undefined) {
      return;
    }
    try {
      if (this.usesGlobalRectEvent) {
        petWindow.off('rectChangeInGlobalDisplay', this.onRectChange);
      } else {
        petWindow.off('windowRectChange', this.onRectChange);
      }
      await petWindow.destroyWindow();
    } catch (_) {
      // Ability 销毁时窗口可能已由系统回收。
    }
  }

  private async showInternal(): Promise<void> {
    const existing = this.petWindow;
    if (existing !== undefined) {
      try {
        await existing.showWindow();
        await this.saveVisibility(true);
        AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, true);
        return;
      } catch (_) {
        this.petWindow = undefined;
        try {
          await existing.destroyWindow();
        } catch (_) {
          // 旧窗口已被系统回收时继续创建新窗口。
        }
      }
    }

    const position = await this.loadPosition();
    let createdWindow: window.Window | undefined;
    try {
      // 只有 TYPE_FLOAT 能脱离主窗口进入桌面坐标系，不再降级为应用子窗口。
      const petWindow = await window.createWindow({
        name: DESKTOP_PET_WINDOW_NAME,
        windowType: window.WindowType.TYPE_FLOAT,
        ctx: this.context,
      });
      createdWindow = petWindow;
      this.petWindow = petWindow;

      try {
        // API 20+ 的全局坐标事件适配多屏；旧系统保留窗口坐标事件。
        petWindow.on('rectChangeInGlobalDisplay', this.onRectChange);
        this.usesGlobalRectEvent = true;
      } catch (_) {
        this.usesGlobalRectEvent = false;
        petWindow.on('windowRectChange', this.onRectChange);
      }

      // 先设置页面内容，再获取浮窗 UIContext 做 vp→px 转换；内容未建立时
      // getUIContext 可能不可用，若先 resize 会被异常兜底吞掉并留下超大默认窗口。
      await petWindow.setUIContent(DESKTOP_PET_PAGE);
      await this.configureWindow(petWindow, position);
      // setUIContent 可能重置窗口内容面板的默认背景，透明设置必须放在它之后。
      this.applyTransparentSurface(petWindow);
      await petWindow.showWindow();
      await this.saveVisibility(true);
      AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, true);
    } catch (error) {
      this.petWindow = undefined;
      AppStorage.setOrCreate(DESKTOP_PET_VISIBLE_KEY, false);
      if (createdWindow !== undefined) {
        try {
          if (this.usesGlobalRectEvent) {
            createdWindow.off('rectChangeInGlobalDisplay', this.onRectChange);
          } else {
            createdWindow.off('windowRectChange', this.onRectChange);
          }
          await createdWindow.destroyWindow();
        } catch (_) {
          // 权限拒绝或窗口已回收时不再覆盖原始错误。
        }
      }
      hilog.error(0x0000, TAG, `Could not create desktop float window: ${JSON.stringify(error)}`);
      const message = error instanceof Error
        ? error.message
        : 'Unable to create the desktop pet window';
      throw new Error(message);
    }
  }

  private async configureWindow(
    petWindow: window.Window,
    position: PetPosition,
  ): Promise<void> {
    try {
      petWindow.setWindowDecorVisible(false);
    } catch (_) {
      // 窗口已经关闭时忽略配置失败。
    }
    // 桌面宠物是一个有限尺寸的浮窗，不能开启沉浸式全屏布局；否则透明窗口
    // 的触摸层可能覆盖主窗口，导致主窗口无法点击。
    try {
      await petWindow.setWindowLayoutFullScreen(false);
    } catch (_) {
      // 旧系统不支持该配置时继续使用默认的非全屏布局。
    }
    try {
      await petWindow.setWindowTouchable(true);
      await petWindow.setWindowFocusable(false);
    } catch (_) {
      // 部分系统版本不允许修改触摸或焦点策略时，仍保留显式拖动入口。
    }
    try {
      // ArkUI 布局尺寸使用 vp，窗口 resize 接口使用 px；不转换会导致内容超出
      // 浮窗边界，表现为角色只剩中间区域，同时拖动坐标也会发生比例偏移。
      const uiContext = petWindow.getUIContext();
      const widthPx = Math.round(uiContext.vp2px(DESKTOP_PET_WINDOW_WIDTH));
      const heightPx = Math.round(uiContext.vp2px(DESKTOP_PET_WINDOW_HEIGHT));
      await petWindow.resize(widthPx, heightPx);
      if (this.usesGlobalRectEvent) {
        await petWindow.moveWindowToGlobalDisplay(position.x, position.y);
      } else {
        await petWindow.moveWindowToGlobal(position.x, position.y);
      }
    } catch (_) {
      // 位置移动失败不阻断显示，系统会使用默认位置。
    }
  }

  private applyTransparentSurface(petWindow: window.Window): void {
    try {
      // 浮窗背景和页面根节点都必须透明，否则桌面上会出现完整矩形底板。
      petWindow.setWindowBackgroundColor('#00000000');
      petWindow.setWindowShadowRadius(0);
    } catch (_) {
      // 旧系统不支持透明浮窗设置时仍保留角色本身，避免影响主窗口。
    }
  }

  private async loadPosition(): Promise<PetPosition> {
    try {
      const store = await this.getPreferences();
      const x = Number(store.getSync(PET_POSITION_X_KEY, DEFAULT_POSITION_X));
      const y = Number(store.getSync(PET_POSITION_Y_KEY, DEFAULT_POSITION_Y));
      return {
        x: Number.isFinite(x) && Math.abs(x) <= MAX_STORED_COORDINATE
          ? Math.round(x)
          : DEFAULT_POSITION_X,
        y: Number.isFinite(y) && Math.abs(y) <= MAX_STORED_COORDINATE
          ? Math.round(y)
          : DEFAULT_POSITION_Y,
      };
    } catch (_) {
      return { x: DEFAULT_POSITION_X, y: DEFAULT_POSITION_Y };
    }
  }

  private async flushPendingPosition(): Promise<void> {
    const position = this.pendingPosition;
    if (position === undefined) {
      return;
    }
    this.pendingPosition = undefined;
    try {
      const store = await this.getPreferences();
      await store.put(PET_POSITION_X_KEY, position.x);
      await store.put(PET_POSITION_Y_KEY, position.y);
      await store.flush();
    } catch (_) {
      // 位置保存失败只影响下次启动，不影响当前拖动。
    }
  }

  private async saveVisibility(visible: boolean): Promise<void> {
    try {
      const store = await this.getPreferences();
      await store.put(PET_VISIBLE_KEY, visible);
      await store.flush();
    } catch (_) {
      // 显示偏好写失败不影响当前浮窗使用。
    }
  }

  private async getPreferences(): Promise<preferences.Preferences> {
    if (this.preferencesStore === undefined) {
      this.preferencesStore = await preferences.getPreferences(
        this.context.getApplicationContext(),
        PREFERENCES_NAME,
      );
    }
    return this.preferencesStore;
  }
}
