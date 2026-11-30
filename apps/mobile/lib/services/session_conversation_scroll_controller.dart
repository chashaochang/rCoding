import 'package:flutter/widgets.dart';

/// 位置只在布局阶段校准，当前帧绘制前就落在正确消息上。
/// 不使用 jumpTo，避免取消用户仍在进行的拖动或惯性滚动。
final class SessionConversationScrollController extends ScrollController {
  SessionConversationScrollController() : super(keepScrollOffset: false);

  bool managedLayout = false;
  bool Function()? shouldFollowLatest;
  double? Function()? leadingExtent;
  VoidCallback? invalidateLayout;
  double? _anchorTop;
  bool _alignLatest = false;
  bool _hasLayoutRequest = false;

  double get pendingScrollDelta {
    if (!hasClients || position is! _ConversationScrollPosition) return 0;
    final current = position as _ConversationScrollPosition;
    return current.pixels - (current.lastLayoutPixels ?? current.pixels);
  }

  void prepareLayout({double? anchorTop, bool latest = false}) {
    _anchorTop = anchorTop;
    _alignLatest = latest;
    _hasLayoutRequest = true;
    invalidateLayout?.call();
  }

  void cancelPendingLayout() {
    _hasLayoutRequest = false;
    _alignLatest = false;
  }

  @override
  ScrollPosition createScrollPosition(
    ScrollPhysics physics,
    ScrollContext context,
    ScrollPosition? oldPosition,
  ) => _ConversationScrollPosition(
    owner: this,
    physics: physics,
    context: context,
    oldPosition: oldPosition,
  );
}

final class _ConversationScrollPosition
    extends ScrollPositionWithSingleContext {
  _ConversationScrollPosition({
    required this.owner,
    required super.physics,
    required super.context,
    super.oldPosition,
  }) : super(keepScrollOffset: false);

  final SessionConversationScrollController owner;
  double? _lastViewportDimension;
  double? lastLayoutPixels;
  double? _resizeTarget;
  bool _correctingLayout = false;

  @override
  Future<void> ensureVisible(
    RenderObject object, {
    double alignment = 0,
    Duration duration = Duration.zero,
    Curve curve = Curves.ease,
    ScrollPositionAlignmentPolicy alignmentPolicy =
        ScrollPositionAlignmentPolicy.explicit,
    RenderObject? targetRenderObject,
  }) {
    if (owner.managedLayout) owner.cancelPendingLayout();
    // 视口已统一补偿底部锚点；此处沿用原生策略，避免搜索定位重复加高。
    return super.ensureVisible(
      object,
      alignment: alignment,
      duration: duration,
      curve: curve,
      alignmentPolicy: alignmentPolicy,
      targetRenderObject: targetRenderObject,
    );
  }

  @override
  bool applyContentDimensions(double minScrollExtent, double maxScrollExtent) {
    if (owner.managedLayout) {
      final leading = owner.leadingExtent?.call();
      if (leading != null && leading.isFinite) {
        // center 默认将最小 offset 限制为不大于 0；分界靠近列表顶部时会因此
        // 多出一段可滚入的空白。用已布局的前半段高度还原真实顶部边界。
        minScrollExtent = (viewportDimension - leading)
            .clamp(double.negativeInfinity, maxScrollExtent)
            .toDouble();
      }
      final resized = _lastViewportDimension != viewportDimension;
      final follow = owner.shouldFollowLatest?.call() ?? false;
      final contentChanged =
          !hasContentDimensions || this.maxScrollExtent != maxScrollExtent;
      if (resized && !follow && _lastViewportDimension != null) {
        _resizeTarget ??= pixels + viewportDimension - _lastViewportDimension!;
      }
      final target = owner._hasLayoutRequest
          ? owner._alignLatest
                ? maxScrollExtent
                : viewportDimension - (owner._anchorTop ?? 0)
          : (resized || contentChanged) && follow
          ? maxScrollExtent
          : _resizeTarget;
      if (target != null && target.isFinite) {
        _correctingLayout = true;
        final bounded = target
            .clamp(minScrollExtent, maxScrollExtent)
            .toDouble();
        if ((pixels - bounded).abs() > 0.01) {
          // center 的零点位于视口底部，锚点位置必须在同一次布局内换算。
          // 返回 false 让 Viewport 重排；此时尚未绘制，不会闪出中间位置。
          // correctBy 同时通知滚动物理层坐标系已改变，使惯性模拟从新坐标继续；
          // 仅改 pixels 会让下一次惯性 tick 写回旧坐标，造成反向跳动。
          correctBy(bounded - pixels);
          return false;
        }
      }
    }
    final accepted = super.applyContentDimensions(
      minScrollExtent,
      maxScrollExtent,
    );
    if (accepted) {
      lastLayoutPixels = pixels;
      _lastViewportDimension = viewportDimension;
      owner._hasLayoutRequest = false;
      _resizeTarget = null;
      _correctingLayout = false;
    }
    return accepted;
  }

  @override
  bool correctForNewDimensions(
    ScrollMetrics oldPosition,
    ScrollMetrics newPosition,
  ) {
    // 本轮已用真实消息坐标完成校准，不能再套用旧坐标系的边界补偿。
    return _correctingLayout ||
        super.correctForNewDimensions(oldPosition, newPosition);
  }
}
