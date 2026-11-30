import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_theme_tokens.dart';

/// 统一管理 Android / iOS 状态栏与底部手势横条（Gesture Bar / Home Indicator）沉浸样式及安全区。
abstract final class AppSystemUi {
  /// 启动全屏 Edge-to-Edge 模式，使页面背景与底栏渐隐自然延伸至系统手势横条下方。
  static void enableEdgeToEdge() {
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  }

  /// 根据当前主题生成兼顾顶部状态栏与底部手势横条的透明沉浸式系统栏样式。
  static SystemUiOverlayStyle overlayStyleFor(AppThemeTokens tokens) {
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    final iconBrightness = isDark ? Brightness.light : Brightness.dark;
    return (isDark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark)
        .copyWith(
          statusBarColor: Colors.transparent,
          statusBarIconBrightness: iconBrightness,
          statusBarBrightness: isDark ? Brightness.dark : Brightness.light,
          systemStatusBarContrastEnforced: false,
          systemNavigationBarColor: Colors.transparent,
          systemNavigationBarDividerColor: Colors.transparent,
          systemNavigationBarIconBrightness: iconBrightness,
          systemNavigationBarContrastEnforced: false,
        );
  }

  /// 计算底部系统手势横条（Android Gesture Navigation / iOS Home Indicator）安全高度。
  /// 软键盘弹起时系统横条已被键盘覆盖，返回 0 避免叠加多余留白。
  static double bottomSafeInset(BuildContext context) {
    if (MediaQuery.viewInsetsOf(context).bottom > 0) {
      return 0;
    }
    final paddingBottom = MediaQuery.paddingOf(context).bottom;
    final viewPaddingBottom = MediaQuery.viewPaddingOf(context).bottom;
    final explicitBottom = math.max(paddingBottom, viewPaddingBottom);
    if (explicitBottom > 0) {
      return explicitBottom;
    }
    // 部分 Android 全面屏手势模式隐藏了 navigationBars inset，但保留底部手势触发区。
    final gestureBottom = MediaQuery.systemGestureInsetsOf(context).bottom;
    if (gestureBottom > 0) {
      return math.min(gestureBottom, 20.0);
    }
    return 0;
  }
}
