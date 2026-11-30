import 'package:flutter/material.dart';

import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';

/// 分组以底色和留白建立层次，不叠加描边或阴影。
class SettingsSurface extends StatelessWidget {
  const SettingsSurface({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(20),
    this.color,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final Color? color;

  @override
  Widget build(BuildContext context) => Material(
    color: color ?? context.appThemeTokens.surface,
    borderRadius: AppSettingsStyle.panelRadius,
    clipBehavior: Clip.antiAlias,
    child: Padding(padding: padding, child: child),
  );
}
