import 'package:flutter/material.dart';

import 'app_layout_tokens.dart';
import 'app_theme_tokens.dart';

/// 悬浮操作层共用材质。只绘制静态填充和阴影，不对滚动正文做实时模糊。
abstract final class AppFloatingStyle {
  static const double toolbarHeight = 64;
  static const double controlHeight = 48;
  static const double navigationInset = 12;
  static const double groupGap = 8;
  // 悬浮操作入口和弹窗按钮共用胶囊轮廓，避免误用表单控件的小圆角。
  static const OutlinedBorder actionShape = StadiumBorder();

  static BoxDecoration surface(
    AppThemeTokens tokens, {
    bool circular = false,
    BorderRadius radius = const BorderRadius.all(Radius.circular(999)),
    bool focused = false,
    bool reserveFocusBorder = false,
  }) {
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    // 深色模式下纯黑阴影难以勾勒边界，常态补充 1px 低对比描边增强层次感。
    final idleBorderColor = isDark
        ? tokens.border.withValues(alpha: 0.65)
        : Colors.transparent;
    return BoxDecoration(
      color: tokens.surface.withValues(alpha: 0.94),
      shape: circular ? BoxShape.circle : BoxShape.rectangle,
      borderRadius: circular ? null : radius,
      // 输入框预留透明边框的尺寸，聚焦显色时不改变高度和按钮对齐。
      border: focused || reserveFocusBorder || isDark
          ? Border.all(
              color: focused
                  ? tokens.primary.withValues(alpha: isDark ? 0.55 : 0.20)
                  : idleBorderColor,
            )
          : null,
      boxShadow: [
        BoxShadow(
          color: tokens.shadow.withValues(alpha: focused ? 0.12 : 0.08),
          blurRadius: 12,
          offset: const Offset(0, 3),
        ),
      ],
    );
  }

  static BoxDecoration edgeFade(
    AppThemeTokens tokens, {
    bool fromBottom = false,
  }) => BoxDecoration(
    gradient: LinearGradient(
      begin: fromBottom ? Alignment.bottomCenter : Alignment.topCenter,
      end: fromBottom ? Alignment.topCenter : Alignment.bottomCenter,
      stops: const [0, 0.28, 0.84, 1],
      colors: [
        tokens.surfaceRaised.withValues(alpha: 0.78),
        tokens.surfaceRaised.withValues(alpha: 0.62),
        tokens.surfaceRaised.withValues(alpha: 0),
        tokens.surfaceRaised.withValues(alpha: 0),
      ],
    ),
  );

  static BoxDecoration panel(AppThemeTokens tokens) =>
      surface(tokens, radius: AppLayoutTokens.panelRadius);
}
