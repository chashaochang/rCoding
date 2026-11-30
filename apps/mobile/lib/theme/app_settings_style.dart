import 'package:flutter/material.dart';

import 'app_button_style.dart';
import 'app_theme_tokens.dart';

/// 设置与用量页面共用平面圆角层级；投影留给菜单和弹层。
abstract final class AppSettingsStyle {
  static const panelRadius = BorderRadius.all(Radius.circular(24));
  static const controlRadius = BorderRadius.all(Radius.circular(16));
  static const touchTarget = 48.0;
  static const contentMaxWidth = 680.0;

  static ThemeData theme(ThemeData base, AppThemeTokens tokens) {
    const input = OutlineInputBorder(
      borderRadius: controlRadius,
      borderSide: BorderSide.none,
    );
    const pill = StadiumBorder();
    const button = ButtonStyle(
      minimumSize: WidgetStatePropertyAll(Size(48, 48)),
      padding: WidgetStatePropertyAll(
        EdgeInsets.symmetric(horizontal: 20, vertical: 12),
      ),
      shape: WidgetStatePropertyAll(pill),
      elevation: WidgetStatePropertyAll(0),
      tapTargetSize: MaterialTapTargetSize.padded,
    );
    return base.copyWith(
      cardTheme: CardThemeData(
        color: tokens.surface,
        elevation: 0,
        margin: EdgeInsets.zero,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        clipBehavior: Clip.antiAlias,
        shape: const RoundedRectangleBorder(borderRadius: panelRadius),
      ),
      inputDecorationTheme: base.inputDecorationTheme.copyWith(
        filled: true,
        fillColor: tokens.surfaceSoft,
        border: input,
        enabledBorder: input,
        disabledBorder: input,
        focusedBorder: input.copyWith(
          borderSide: BorderSide(color: tokens.primary, width: 1.5),
        ),
        errorBorder: input.copyWith(
          borderSide: BorderSide(color: tokens.danger),
        ),
        focusedErrorBorder: input.copyWith(
          borderSide: BorderSide(color: tokens.danger, width: 1.5),
        ),
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 16,
          vertical: 16,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        // merge 只补空属性，圆角和触控尺寸必须由新规范优先提供。
        style: button.merge(base.filledButtonTheme.style),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: button.merge(AppButtonStyle.secondary(tokens)),
      ),
      textButtonTheme: TextButtonThemeData(
        style: button.merge(base.textButtonTheme.style),
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: button.copyWith(
          side: const WidgetStatePropertyAll(BorderSide.none),
        ),
      ),
      chipTheme: base.chipTheme.copyWith(
        shape: pill,
        side: BorderSide.none,
        backgroundColor: tokens.surface,
        selectedColor: tokens.primarySoft,
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        elevation: 0,
        pressElevation: 0,
      ),
      listTileTheme: base.listTileTheme.copyWith(
        shape: const RoundedRectangleBorder(borderRadius: controlRadius),
        minVerticalPadding: 12,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      ),
      expansionTileTheme: base.expansionTileTheme.copyWith(
        shape: const RoundedRectangleBorder(borderRadius: panelRadius),
        collapsedShape: const RoundedRectangleBorder(borderRadius: panelRadius),
        backgroundColor: tokens.surface,
        collapsedBackgroundColor: tokens.surface,
        tilePadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
        childrenPadding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: (base.iconButtonTheme.style ?? const ButtonStyle()).copyWith(
          minimumSize: const WidgetStatePropertyAll(Size(48, 48)),
        ),
      ),
    );
  }
}
