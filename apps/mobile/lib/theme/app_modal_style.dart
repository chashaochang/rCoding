import 'package:flutter/material.dart';

import 'app_floating_style.dart';
import 'app_layout_tokens.dart';
import 'app_settings_style.dart';
import 'app_theme_tokens.dart';

/// 弹层使用实体表面与轻投影，不透出正文，也不采样或模糊长会话。
abstract final class AppModalStyle {
  static const double sheetHandleTop = 10;
  static const double sheetHandleHeight = 4;
  static const double sheetContentTop = 28;
  static const double elevation = 3;
  static Color shadowColor(AppThemeTokens tokens) =>
      tokens.shadow.withValues(alpha: 0.16);

  static Color surface(AppThemeTokens tokens) => tokens.surface;

  static Color barrier(AppThemeTokens tokens) =>
      tokens.shadow.withValues(alpha: 0.30);

  static RoundedRectangleBorder shape(
    AppThemeTokens tokens, {
    bool menu = false,
  }) => RoundedRectangleBorder(borderRadius: AppSettingsStyle.panelRadius);

  static DialogThemeData dialogTheme(AppThemeTokens tokens) => DialogThemeData(
    backgroundColor: surface(tokens),
    surfaceTintColor: Colors.transparent,
    shadowColor: shadowColor(tokens),
    barrierColor: barrier(tokens),
    elevation: elevation,
    shape: shape(tokens),
    insetPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 20),
    constraints: const BoxConstraints(
      minWidth: 280,
      maxWidth: AppLayoutTokens.contentMaxWidth,
    ),
    clipBehavior: Clip.antiAlias,
    titleTextStyle: TextStyle(
      fontFamily: 'AlibabaPuHuiTi',
      fontSize: 18,
      fontWeight: FontWeight.w600,
      color: tokens.textPrimary,
    ),
    contentTextStyle: TextStyle(
      fontFamily: 'AlibabaPuHuiTi',
      fontSize: 14,
      height: 1.5,
      color: tokens.textSecondary,
    ),
  );

  static PopupMenuThemeData popupMenuTheme(AppThemeTokens tokens) =>
      PopupMenuThemeData(
        color: surface(tokens),
        surfaceTintColor: Colors.transparent,
        shadowColor: tokens.shadow.withValues(alpha: 0.12),
        elevation: elevation,
        shape: shape(tokens, menu: true),
      );

  static BoxDecoration menuDecoration(AppThemeTokens tokens) =>
      AppFloatingStyle.panel(tokens).copyWith(
        color: surface(tokens),
        borderRadius: AppSettingsStyle.panelRadius,
      );

  /// 弹层内表单与设置共用圆角层级，不影响页面消息和编辑器密度。
  static ThemeData contentTheme(ThemeData base, AppThemeTokens tokens) {
    base = AppSettingsStyle.theme(base, tokens);
    const size = WidgetStatePropertyAll(
      Size(88, AppFloatingStyle.controlHeight),
    );
    const padding = WidgetStatePropertyAll(
      EdgeInsets.symmetric(horizontal: 20, vertical: 12),
    );
    const shape = WidgetStatePropertyAll<OutlinedBorder>(
      AppFloatingStyle.actionShape,
    );
    ButtonStyle buttons(ButtonStyle? original) =>
        (original ?? const ButtonStyle()).copyWith(
          minimumSize: size,
          padding: padding,
          shape: shape,
          elevation: const WidgetStatePropertyAll(0),
        );
    return base.copyWith(
      dialogTheme: dialogTheme(tokens),
      listTileTheme: base.listTileTheme.copyWith(
        shape: const RoundedRectangleBorder(
          borderRadius: AppSettingsStyle.controlRadius,
        ),
      ),
      textTheme: base.textTheme.copyWith(
        titleLarge: base.textTheme.titleLarge?.copyWith(
          fontSize: 18,
          fontWeight: FontWeight.w600,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: buttons(base.filledButtonTheme.style),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: buttons(base.outlinedButtonTheme.style),
      ),
      textButtonTheme: TextButtonThemeData(
        style: buttons(base.textButtonTheme.style).copyWith(
          foregroundColor: WidgetStateProperty.resolveWith(
            (states) => tokens.textPrimary.withValues(
              alpha: states.contains(WidgetState.disabled) ? 0.38 : 1,
            ),
          ),
          backgroundColor: WidgetStatePropertyAll(tokens.surfaceSoft),
        ),
      ),
    );
  }
}
