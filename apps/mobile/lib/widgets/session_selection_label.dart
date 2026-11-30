import 'package:flutter/material.dart';

import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';

/// 选择动效不参与业务计时；辅助导航和系统减少动效均直接呈现最终状态。
Duration sessionSelectionMotionDuration(BuildContext context) =>
    MediaQuery.maybeAccessibleNavigationOf(context) == true
    ? Duration.zero
    : AppMotion.resolve(context, const Duration(milliseconds: 180));

/// 仅淡入当前步骤，不保留离场列表，避免重复交互、重复 key 和滚动控制器挂载。
class SessionSelectionTransition extends StatelessWidget {
  const SessionSelectionTransition({
    super.key,
    required this.stage,
    required this.child,
    this.offset = const Offset(0, 6),
  });

  final Object stage;
  final Widget child;
  final Offset offset;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    key: ValueKey(stage),
    tween: Tween(begin: 0, end: 1),
    duration: sessionSelectionMotionDuration(context),
    curve: AppMotion.enterCurve,
    // 子树只在步骤或数据变化时构建，动画帧不重新筛选目录或测量模型文本。
    child: child,
    builder: (context, progress, child) => Opacity(
      opacity: 0.72 + 0.28 * progress,
      child: Transform.translate(offset: offset * (1 - progress), child: child),
    ),
  );
}

/// 勾选悬浮在顶部留白内，选中状态不改变正文宽度或高度。
class SessionSelectionLabel extends StatelessWidget {
  const SessionSelectionLabel({
    super.key,
    required this.label,
    required this.selected,
    this.style,
  });

  static const verticalPadding = 22.0;
  final String label;
  final bool selected;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) => Stack(
    children: [
      Padding(
        padding: const EdgeInsets.only(top: 14, bottom: 8),
        child: SizedBox(
          width: double.infinity,
          child: Text(label, style: style, softWrap: true),
        ),
      ),
      PositionedDirectional(
        top: 1,
        end: 0,
        child: IgnorePointer(
          child: ExcludeSemantics(
            child: TweenAnimationBuilder<double>(
              tween: Tween(end: selected ? 1 : 0),
              duration: sessionSelectionMotionDuration(context),
              curve: AppMotion.enterCurve,
              child: Icon(
                Icons.check_rounded,
                size: 12,
                color: context.appThemeTokens.accent,
              ),
              builder: (context, progress, child) => progress == 0 && !selected
                  ? const SizedBox.shrink()
                  : Opacity(
                      opacity: progress,
                      child: Transform.scale(
                        scale: 0.85 + 0.15 * progress,
                        child: child,
                      ),
                    ),
            ),
          ),
        ),
      ),
    ],
  );
}
