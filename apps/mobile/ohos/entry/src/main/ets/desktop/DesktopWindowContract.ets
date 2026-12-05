import { window } from '@kit.ArkUI';

export const DESKTOP_WINDOW_CHANNEL = 'rcodex/harmony_desktop';
export const DESKTOP_ACTION_EVENT = 'RCODEX_DESKTOP_ACTION';
export const DESKTOP_NAMESPACE_KEY = 'rcodexDesktopNamespace';
export const DESKTOP_TOOL_OPEN_KEY = 'rcodexDesktopToolOpen';
export const DESKTOP_CAN_GO_BACK_KEY = 'rcodexDesktopCanGoBack';
export const DESKTOP_CAN_GO_FORWARD_KEY = 'rcodexDesktopCanGoForward';
export const DESKTOP_APP_UPDATE_KEY = 'rcodexDesktopAppUpdate';
export const DESKTOP_USER_INITIALS_KEY = 'rcodexDesktopUserInitials';
export const DESKTOP_PET_VISIBLE_KEY = 'rcodexDesktopPetVisible';
export const DESKTOP_PET_STATE_KEY = 'rcodexDesktopPetState';
export const DESKTOP_PET_TITLE_KEY = 'rcodexDesktopPetTitle';
export const DESKTOP_PET_UNREAD_COUNT_KEY = 'rcodexDesktopPetUnreadCount';
export const DESKTOP_PET_ACTION_EVENT = 'RCODEX_DESKTOP_PET_ACTION';
export const DESKTOP_PET_WINDOW_NAME = 'rcodex_desktop_pet';
export const DESKTOP_PET_PAGE = 'pages/DesktopPet';
// 浮窗比角色绘制区多留 10vp 内边距，控制桌面覆盖范围并保留完整显示空间。
export const DESKTOP_PET_WINDOW_WIDTH = 200;
export const DESKTOP_PET_WINDOW_HEIGHT = 200;

export enum DesktopAction {
  Back = 'back',
  Forward = 'forward',
  Refresh = 'refresh',
  Gateway = 'gateway',
  Install = 'install',
  AppUpdate = 'appUpdate',
  Settings = 'settings',
  Logout = 'logout',
  Pet = 'pet',
}

export enum DesktopPetState {
  Offline = 'offline',
  Idle = 'idle',
  Working = 'working',
  NeedsInput = 'needs_input',
  Ready = 'ready',
  Blocked = 'blocked',
}

export class DesktopTitleInsets {
  readonly right: number;
  readonly height: number;

  constructor(buttonRight: number, buttonTop: number, buttonWidth: number, buttonHeight: number) {
    // 窗口接口返回相对右上角的 vp 值，和 ArkUI 布局使用同一单位。
    this.right = Math.ceil(buttonRight + buttonWidth) + 8;
    this.height = Math.max(40, Math.ceil(buttonTop + buttonHeight));
  }

  static fromRect(rect: window.TitleButtonRect): DesktopTitleInsets | undefined {
    if (![rect.right, rect.top, rect.width, rect.height].every((value: number) => Number.isFinite(value)) ||
      rect.right < 0 || rect.top < 0 || rect.width <= 0 || rect.height <= 0) {
      return undefined;
    }
    return new DesktopTitleInsets(rect.right, rect.top, rect.width, rect.height);
  }
}

export function integrateWindowTitle(mainWindow: window.Window): DesktopTitleInsets | undefined {
  try {
    mainWindow.setWindowDecorVisible(false);
    if (!mainWindow.getWindowDecorVisible()) {
      const insets = DesktopTitleInsets.fromRect(mainWindow.getTitleButtonRect());
      if (insets !== undefined) {
        return insets;
      }
    }
  } catch (_) {
    // 部分窗口形态不支持隐藏标题或获取三键区域。
  }
  mainWindow.setWindowDecorVisible(true);
  return undefined;
}
