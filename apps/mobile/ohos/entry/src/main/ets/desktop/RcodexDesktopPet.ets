import { common } from '@kit.AbilityKit';
import { pointer } from '@kit.InputKit';
import { window } from '@kit.ArkUI';
import {
  DESKTOP_PET_ACTION_EVENT,
  DESKTOP_PET_STATE_KEY,
  DESKTOP_PET_TITLE_KEY,
  DESKTOP_PET_UNREAD_COUNT_KEY,
  DESKTOP_PET_WINDOW_HEIGHT,
  DESKTOP_PET_WINDOW_NAME,
  DESKTOP_PET_WINDOW_WIDTH,
  DesktopPetState,
} from './DesktopWindowContract';

// 角色缩小到 180vp，外层浮窗只保留 10vp 对称留白，避免透明窗口覆盖过大。
const PET_IMAGE_SIZE = 180;
const PET_IMAGE_PADDING = 10;
const FRAME_INTERVAL = 360;
const LONG_PRESS_FEEDBACK_DELAY = 140;
const DRAG_START_THRESHOLD = 4;

interface DragPoint {
  x: number;
  y: number;
}

interface WindowPoint {
  x: number;
  y: number;
}

type DragCoordinateMode = 'globalDisplay' | 'window';

/**
 * 独立桌面宠物的内容。
 *
 * 这里不承载 WebView 或页面布局，只绘制角色、播放帧动画并接收鼠标/触摸
 * 交互。桌面 PC 只接收鼠标事件，避免鸿蒙同时派发触摸和鼠标事件时出现
 * 两条窗口移动链路。窗口的创建、全局坐标和位置持久化由窗口控制器负责。
 */
@Component
export struct RcodexDesktopPet {
  @StorageLink(DESKTOP_PET_STATE_KEY) petState: string = DesktopPetState.Idle;
  @StorageLink(DESKTOP_PET_TITLE_KEY) petTitle: string = '';
  @StorageLink(DESKTOP_PET_UNREAD_COUNT_KEY) petUnreadCount: number = 0;
  @State private frameIndex: number = 0;
  @State private bobOffset: number = 0;
  @State private pointerPressed: boolean = false;
  @State private longPressActive: boolean = false;
  private frameTimer: number = 0;
  private motionTimer: number = 0;
  private pressTimer: number = 0;
  private dragActive: boolean = false;
  private dragMoved: boolean = false;
  private dragStartPointer?: DragPoint;
  private dragStartWindow?: WindowPoint;
  private dragCoordinateMode: DragCoordinateMode = 'window';
  private pendingWindowPosition?: WindowPoint;
  private pendingMoveMode: DragCoordinateMode = 'window';
  private moveInFlight: boolean = false;
  private readonly context = getContext(this) as common.UIAbilityContext;

  aboutToAppear(): void {
    // 使用普通 Image 自己切帧，避免 ImageAnimator 不支持动态更新 images 的限制。
    this.frameTimer = setInterval(() => {
      this.frameIndex += 1;
    }, FRAME_INTERVAL);
    // 独立低频动作让宠物即使没有任务也持续有生命感，不依赖 Flutter 重绘。
    this.motionTimer = setInterval(() => {
      animateTo({ duration: 460, curve: Curve.EaseInOut }, () => {
        this.bobOffset = this.bobOffset === 0 ? -4 : 0;
      });
    }, 760);
  }

  aboutToDisappear(): void {
    if (this.motionTimer > 0) {
      clearInterval(this.motionTimer);
      this.motionTimer = 0;
    }
    if (this.frameTimer > 0) {
      clearInterval(this.frameTimer);
      this.frameTimer = 0;
    }
    this.clearPressTimer();
    this.dragActive = false;
    this.dragStartPointer = undefined;
    this.dragStartWindow = undefined;
    this.dragCoordinateMode = 'window';
    this.pendingWindowPosition = undefined;
    this.pendingMoveMode = 'window';
    this.restorePointerStyle();
  }

  private readWindowPosition(mode: DragCoordinateMode): WindowPoint | undefined {
    try {
      const properties = window.findWindow(DESKTOP_PET_WINDOW_NAME).getWindowProperties();
      // 一次拖动固定使用一套坐标系，不能在 globalDisplayRect/windowRect 之间切换。
      const rect = mode === 'globalDisplay' && properties.globalDisplayRect !== undefined
        ? properties.globalDisplayRect
        : properties.windowRect;
      if (Number.isFinite(rect.left) && Number.isFinite(rect.top)) {
        return { x: rect.left, y: rect.top };
      }
    } catch (_) {
      // 窗口销毁过程中收到迟到事件时忽略。
    }
    return undefined;
  }

  private pointerPoint(x: number, y: number): DragPoint | undefined {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return undefined;
    }
    return { x, y };
  }

  private vpToPx(value: number): number | undefined {
    if (!Number.isFinite(value)) {
      return undefined;
    }
    try {
      const converted = this.getUIContext().vp2px(value);
      return Number.isFinite(converted) ? converted : undefined;
    } catch (_) {
      return undefined;
    }
  }

  private beginDrag(pointerX: number, pointerY: number): void {
    const pointer = this.pointerPoint(pointerX, pointerY);
    const position = this.readWindowPosition(this.dragCoordinateMode);
    if (pointer === undefined || position === undefined) {
      return;
    }
    this.dragActive = true;
    this.dragMoved = false;
    this.dragStartPointer = pointer;
    this.dragStartWindow = position;
  }

  private queueWindowMove(position: WindowPoint, mode: DragCoordinateMode): void {
    this.pendingWindowPosition = position;
    this.pendingMoveMode = mode;
    if (this.moveInFlight) {
      return;
    }
    this.moveInFlight = true;
    this.flushWindowMoves().catch(() => {
      this.moveInFlight = false;
    });
  }

  private async flushWindowMoves(): Promise<void> {
    try {
      while (this.pendingWindowPosition !== undefined) {
        const position = this.pendingWindowPosition;
        const mode = this.pendingMoveMode;
        this.pendingWindowPosition = undefined;
        const petWindow = window.findWindow(DESKTOP_PET_WINDOW_NAME);
        if (mode === 'globalDisplay') {
          // 全局显示器坐标和当前屏幕坐标语义不同；一次拖动固定使用全局
          // 显示器接口，不能在异常时切换到另一套坐标 API 造成位置闪回。
          await petWindow.moveWindowToGlobalDisplay(position.x, position.y);
        } else {
          // windowX/windowY 与 windowRect 属于同一显示器坐标系，保持成对使用。
          await petWindow.moveWindowToGlobal(position.x, position.y);
        }
      }
    } finally {
      this.moveInFlight = false;
      // 结束时如果又收到最后一个移动事件，再启动一次合并任务。
      if (this.pendingWindowPosition !== undefined) {
        this.queueWindowMove(this.pendingWindowPosition, this.pendingMoveMode);
      }
    }
  }

  private moveDrag(pointerX: number, pointerY: number): void {
    if (!this.dragActive || this.dragStartPointer === undefined || this.dragStartWindow === undefined) {
      return;
    }
    const pointer = this.pointerPoint(pointerX, pointerY);
    if (pointer === undefined) {
      return;
    }
    const deltaX = pointer.x - this.dragStartPointer.x;
    const deltaY = pointer.y - this.dragStartPointer.y;
    if (!this.dragMoved && Math.hypot(deltaX, deltaY) >= DRAG_START_THRESHOLD) {
      this.dragMoved = true;
    }
    this.queueWindowMove({
      x: Math.round(this.dragStartWindow.x + deltaX),
      y: Math.round(this.dragStartWindow.y + deltaY),
    }, this.dragCoordinateMode);
  }

  private mousePoint(event: MouseEvent, mode: DragCoordinateMode): DragPoint | undefined {
    // 拖动期间不允许某个事件缺少全局字段就偷偷切到窗口坐标，否则窗口会来回跳。
    if (mode === 'globalDisplay') {
      if (!Number.isFinite(event.globalDisplayX) || !Number.isFinite(event.globalDisplayY)) {
        return undefined;
      }
      const x = this.vpToPx(event.globalDisplayX as number);
      const y = this.vpToPx(event.globalDisplayY as number);
      return x === undefined || y === undefined ? undefined : this.pointerPoint(x, y);
    }
    const x = this.vpToPx(event.windowX);
    const y = this.vpToPx(event.windowY);
    return x === undefined || y === undefined ? undefined : this.pointerPoint(x, y);
  }

  private finishDrag(): void {
    this.dragActive = false;
    this.dragStartPointer = undefined;
    this.dragStartWindow = undefined;
  }

  private setPointerStyle(style: pointer.PointerStyle): void {
    try {
      this.getUIContext().getCursorController().setCursor(style);
    } catch (_) {
      // 某些预览器没有桌面指针上下文，不影响宠物的点击和拖动。
    }
  }

  private restorePointerStyle(): void {
    try {
      this.getUIContext().getCursorController().restoreDefault();
    } catch (_) {
      // 窗口销毁或非桌面预览器中忽略恢复失败。
    }
  }

  private clearPressTimer(): void {
    if (this.pressTimer > 0) {
      clearTimeout(this.pressTimer);
      this.pressTimer = 0;
    }
  }

  private beginPress(pointerX: number, pointerY: number): void {
    this.clearPressTimer();
    this.pointerPressed = true;
    this.longPressActive = false;
    this.setPointerStyle(pointer.PointerStyle.HAND_GRABBING);
    this.pressTimer = setTimeout(() => {
      this.longPressActive = true;
      this.pressTimer = 0;
    }, LONG_PRESS_FEEDBACK_DELAY);
    this.beginDrag(pointerX, pointerY);
  }

  private endPress(): void {
    this.clearPressTimer();
    this.pointerPressed = false;
    this.longPressActive = false;
    this.finishDrag();
    this.setPointerStyle(pointer.PointerStyle.HAND_OPEN);
  }

  private handleMouse(event: MouseEvent): void {
    if (event.action === MouseAction.Press && event.button === MouseButton.Left) {
      const hasGlobalPoint = Number.isFinite(event.globalDisplayX) && Number.isFinite(event.globalDisplayY);
      this.dragCoordinateMode = hasGlobalPoint ? 'globalDisplay' : 'window';
      const point = this.mousePoint(event, this.dragCoordinateMode);
      if (point !== undefined) {
        this.beginPress(point.x, point.y);
      }
      return;
    }
    if (event.action === MouseAction.Release && event.button === MouseButton.Left) {
      const point = this.mousePoint(event, this.dragCoordinateMode);
      if (point !== undefined) {
        // 释放事件就是最后一个可靠指针位置，先提交再结束拖动。
        this.moveDrag(point.x, point.y);
      }
      this.endPress();
      return;
    }
    if (event.action === MouseAction.Move) {
      const point = this.mousePoint(event, this.dragCoordinateMode);
      if (point !== undefined) {
        this.moveDrag(point.x, point.y);
      }
      this.setPointerStyle(
        this.pointerPressed
          ? pointer.PointerStyle.HAND_GRABBING
          : pointer.PointerStyle.HAND_OPEN,
      );
      return;
    }
    if (event.action === MouseAction.Hover) {
      this.setPointerStyle(pointer.PointerStyle.HAND_OPEN);
    }
  }

  private handleClick(): void {
    // 拖拽结束后 ArkUI 可能补发一次 click，不能把移动误判为唤回会话。
    if (this.dragMoved) {
      this.dragMoved = false;
      return;
    }
    this.context.eventHub.emit(DESKTOP_PET_ACTION_EVENT, 'clicked');
  }

  private framesForState(state: string): Array<Resource> {
    if (state === DesktopPetState.Working) {
      return this.workingFrames();
    }
    if (state === DesktopPetState.NeedsInput) {
      return this.waitingFrames();
    }
    if (state === DesktopPetState.Ready) {
      return this.successFrames();
    }
    if (state === DesktopPetState.Blocked) {
      return this.errorFrames();
    }
    return this.idleFrames();
  }

  private currentFrame(): Resource {
    const frames = this.framesForState(this.petState);
    return frames[this.frameIndex % frames.length];
  }

  @Builder
  private renderAnimation() {
    Image(this.currentFrame())
      .width(PET_IMAGE_SIZE)
      .height(PET_IMAGE_SIZE)
      .objectFit(ImageFit.Contain)
      // 不允许 ArkUI 把宠物 PNG 识别为可拖动图片；窗口移动由手动全局坐标更新接管。
      .draggable(false)
      .offset({
        x: 0,
        y: this.bobOffset + (this.pointerPressed ? 2 : 0),
      })
      .scale({
        x: this.longPressActive ? 0.94 : 1,
        y: this.longPressActive ? 0.94 : 1,
      })
      .opacity(this.longPressActive ? 0.92 : 1);
  }

  private idleFrames(): Array<Resource> {
    return [
      $rawfile('pet/deepseek_whale_idle.png'),
    ];
  }

  private workingFrames(): Array<Resource> {
    return [
      $rawfile('pet/deepseek_whale_idle.png'),
      $rawfile('pet/deepseek_whale_wave.png'),
    ];
  }

  private waitingFrames(): Array<Resource> {
    return [
      $rawfile('pet/deepseek_whale_wave.png'),
      $rawfile('pet/deepseek_whale_idle.png'),
    ];
  }

  private successFrames(): Array<Resource> {
    return [
      $rawfile('pet/deepseek_whale_wave.png'),
    ];
  }

  private errorFrames(): Array<Resource> {
    return [
      $rawfile('pet/deepseek_whale_idle.png'),
      $rawfile('pet/deepseek_whale_wave.png'),
    ];
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      this.renderAnimation()
    }
    .width(DESKTOP_PET_WINDOW_WIDTH)
    .height(DESKTOP_PET_WINDOW_HEIGHT)
    .backgroundColor(Color.Transparent)
    .onMouse((event: MouseEvent) => this.handleMouse(event))
    .onHover((isHover: boolean, _event: HoverEvent) => {
      if (isHover) {
        this.setPointerStyle(
          this.pointerPressed
            ? pointer.PointerStyle.HAND_GRABBING
            : pointer.PointerStyle.HAND_OPEN,
        );
      } else if (!this.pointerPressed) {
        this.restorePointerStyle();
      }
    })
    // 只让角色绘制区接收输入，透明内边距不再成为可拖拽的隐形区域。
    .responseRegion({
      x: PET_IMAGE_PADDING,
      y: PET_IMAGE_PADDING,
      width: PET_IMAGE_SIZE,
      height: PET_IMAGE_SIZE,
    })
    .draggable(false)
    .onClick(() => this.handleClick())
    .accessibilityText($r('app.string.desktop_pet'))
  }
}
