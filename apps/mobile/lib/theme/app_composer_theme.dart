import 'package:flutter/material.dart';

/// 自定义输入区不使用 InputDecoration，由主题单独提供普通与聚焦表面。
@immutable
class AppComposerTheme extends ThemeExtension<AppComposerTheme> {
  const AppComposerTheme({required this.idle, required this.focused});

  final BoxDecoration idle;
  final BoxDecoration focused;

  BoxDecoration decorationFor({required bool hasFocus}) =>
      hasFocus ? focused : idle;

  @override
  AppComposerTheme copyWith({BoxDecoration? idle, BoxDecoration? focused}) =>
      AppComposerTheme(
        idle: idle ?? this.idle,
        focused: focused ?? this.focused,
      );

  @override
  AppComposerTheme lerp(ThemeExtension<AppComposerTheme>? other, double t) {
    if (other is! AppComposerTheme) return this;
    return AppComposerTheme(
      idle: BoxDecoration.lerp(idle, other.idle, t)!,
      focused: BoxDecoration.lerp(focused, other.focused, t)!,
    );
  }
}
