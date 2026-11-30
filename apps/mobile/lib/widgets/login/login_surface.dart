import 'package:flutter/material.dart';

import '../../theme/app_layout_tokens.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';

class LoginSurface extends StatelessWidget {
  const LoginSurface({super.key, required this.child, required this.compact});

  final Widget child;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      key: const ValueKey('login-surface'),
      width: double.infinity,
      padding: EdgeInsets.all(
        compact ? AppLayoutTokens.spaceLg : AppLayoutTokens.spaceXl,
      ),
      decoration: BoxDecoration(
        color: tokens.surface,
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: child,
    );
  }
}
