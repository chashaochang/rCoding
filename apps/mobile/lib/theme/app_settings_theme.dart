import 'package:flutter/material.dart';

/// 设置页的主题级布局能力，避免某个视觉主题改变其他主题的组件结构。
@immutable
class AppSettingsTheme extends ThemeExtension<AppSettingsTheme> {
  const AppSettingsTheme({required this.panelAsCard, this.plainRows = false});

  final bool panelAsCard;

  /// Codex 风格设置页使用无底色图标与更简洁的列表排版。
  final bool plainRows;

  @override
  AppSettingsTheme copyWith({bool? panelAsCard, bool? plainRows}) {
    return AppSettingsTheme(
      panelAsCard: panelAsCard ?? this.panelAsCard,
      plainRows: plainRows ?? this.plainRows,
    );
  }

  @override
  AppSettingsTheme lerp(ThemeExtension<AppSettingsTheme>? other, double t) {
    if (other is! AppSettingsTheme) return this;
    return t < 0.5 ? this : other;
  }
}
