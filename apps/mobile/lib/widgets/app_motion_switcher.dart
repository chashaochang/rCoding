import 'package:flutter/material.dart';

import '../theme/app_motion.dart';

/// 用于页面主要状态的统一淡入和轻移切换。
class AppMotionSwitcher extends StatelessWidget {
  const AppMotionSwitcher({
    super.key,
    required this.child,
    this.duration = AppMotion.spatial,
    this.reverseDuration = AppMotion.fast,
    this.alignment = Alignment.center,
    this.slide = true,
    this.expandLayout = false,
  });

  final Widget child;
  final Duration duration;
  final Duration reverseDuration;
  final AlignmentGeometry alignment;
  final bool slide;
  final bool expandLayout;

  @override
  Widget build(BuildContext context) {
    if (AppMotion.disabled(context)) {
      return child;
    }
    return AnimatedSwitcher(
      key: const ValueKey('app-motion-switcher'),
      duration: duration,
      reverseDuration: reverseDuration,
      switchInCurve: AppMotion.enterCurve,
      switchOutCurve: AppMotion.exitCurve,
      layoutBuilder: (currentChild, previousChildren) {
        return Stack(
          alignment: alignment,
          fit: expandLayout ? StackFit.expand : StackFit.loose,
          clipBehavior: Clip.none,
          children: <Widget>[...previousChildren, ?currentChild],
        );
      },
      transitionBuilder: (child, animation) {
        final curvedAnimation = CurvedAnimation(
          parent: animation,
          curve: AppMotion.enterCurve,
          reverseCurve: AppMotion.exitCurve,
        );
        final faded = FadeTransition(opacity: curvedAnimation, child: child);
        if (!slide) {
          return faded;
        }
        return SlideTransition(
          position: Tween<Offset>(
            begin: const Offset(0, 0.035),
            end: Offset.zero,
          ).animate(curvedAnimation),
          child: faded,
        );
      },
      child: child,
    );
  }
}
