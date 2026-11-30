import 'package:flutter/material.dart';

import 'app_theme_tokens.dart';

/// 普通操作通过浅底色区分层级，页面和弹层共用，避免主题切换后重新出现描边。
abstract final class AppButtonStyle {
  static ButtonStyle secondary(AppThemeTokens tokens) => ButtonStyle(
    side: const WidgetStatePropertyAll(BorderSide.none),
    backgroundColor: WidgetStatePropertyAll(tokens.surfaceSoft),
    foregroundColor: WidgetStateProperty.resolveWith(
      (states) => states.contains(WidgetState.disabled)
          ? tokens.textMuted
          : tokens.textPrimary,
    ),
    shape: const WidgetStatePropertyAll(StadiumBorder()),
    elevation: const WidgetStatePropertyAll(0),
  );
}
