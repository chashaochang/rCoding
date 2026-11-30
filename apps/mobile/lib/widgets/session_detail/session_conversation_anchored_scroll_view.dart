import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

/// 会话的双向懒列表固定从视口底部建立零点，所有可见性定位共用该坐标系。
class SessionConversationAnchoredScrollView extends CustomScrollView {
  const SessionConversationAnchoredScrollView({
    super.key,
    required super.controller,
    required super.center,
    required super.slivers,
  }) : super(anchor: 1, physics: const AlwaysScrollableScrollPhysics());

  @override
  Widget buildViewport(
    BuildContext context,
    ViewportOffset offset,
    AxisDirection axisDirection,
    List<Widget> slivers,
  ) {
    assert(axisDirection == AxisDirection.down);
    return _ConversationViewport(
      offset: offset,
      center: center,
      slivers: slivers,
    );
  }
}

class _ConversationViewport extends Viewport {
  _ConversationViewport({
    required super.offset,
    required super.center,
    required super.slivers,
  }) : super(anchor: 1);

  @override
  RenderViewport createRenderObject(BuildContext context) =>
      _ConversationRenderViewport(
        crossAxisDirection: Viewport.getDefaultCrossAxisDirection(
          context,
          axisDirection,
        ),
        offset: offset,
      );
}

class _ConversationRenderViewport extends RenderViewport {
  _ConversationRenderViewport({
    required super.crossAxisDirection,
    required super.offset,
  }) : super(anchor: 1);

  @override
  double scrollOffsetOf(RenderSliver child, double scrollOffsetWithinChild) {
    // 当前 SDK 的基础换算相对 center，未包含 anchor 的视口位移。统一在此
    // 补齐，让单击/选择文本的 showOnScreen 与搜索的 ensureVisible 都正确；
    // 只补 ScrollPosition 会漏掉原生文本选区直接发出的 RenderObject 请求。
    return super.scrollOffsetOf(child, scrollOffsetWithinChild) +
        size.height * anchor;
  }
}
