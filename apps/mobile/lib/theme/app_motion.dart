import 'package:flutter/material.dart';

/// 全局动效节奏。所有非业务计时动画都应从这里取值，并尊重系统减少动画设置。
abstract final class AppMotion {
  static const Duration fast = Duration(milliseconds: 120);
  static const Duration standard = Duration(milliseconds: 200);
  static const Duration spatial = Duration(milliseconds: 280);
  static const Duration emphasis = Duration(milliseconds: 420);

  static const Curve enterCurve = Curves.easeOutCubic;
  static const Curve exitCurve = Curves.easeInCubic;
  static const Curve stateCurve = Curves.easeInOutCubic;

  static bool disabled(BuildContext context) {
    // 仅订阅 disableAnimations 维度，避免键盘 viewInsets 每帧变化触发全屏重建。
    return MediaQuery.maybeDisableAnimationsOf(context) ?? false;
  }

  static Duration resolve(BuildContext context, Duration duration) {
    return disabled(context) ? Duration.zero : duration;
  }
}

/// Android/Fuchsia 页面使用轻微横移与淡入；iOS 继续使用系统 Cupertino 转场。
class AppPageTransitionsBuilder extends PageTransitionsBuilder {
  const AppPageTransitionsBuilder();

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (AppMotion.disabled(context) || route.isFirst) {
      return child;
    }
    final curvedAnimation = CurvedAnimation(
      parent: animation,
      curve: AppMotion.enterCurve,
      reverseCurve: AppMotion.exitCurve,
    );
    return FadeTransition(
      opacity: curvedAnimation,
      child: SlideTransition(
        position: Tween<Offset>(
          begin: const Offset(0.035, 0),
          end: Offset.zero,
        ).animate(curvedAnimation),
        child: child,
      ),
    );
  }
}
