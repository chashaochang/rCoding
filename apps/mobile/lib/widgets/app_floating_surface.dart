import 'package:flutter/material.dart';

import '../theme/app_floating_style.dart';
import '../theme/app_theme_tokens.dart';

class AppFloatingSurface extends StatelessWidget {
  const AppFloatingSurface({
    super.key,
    required this.child,
    this.circular = false,
  });

  final Widget child;
  final bool circular;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: AppFloatingStyle.surface(
      context.appThemeTokens,
      circular: circular,
    ),
    child: circular
        ? SizedBox.square(
            dimension: AppFloatingStyle.controlHeight,
            child: child,
          )
        : SizedBox(height: AppFloatingStyle.controlHeight, child: child),
  );
}

class AppFloatingEdgeFade extends StatelessWidget {
  const AppFloatingEdgeFade({super.key, this.fromBottom = false});

  final bool fromBottom;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: AppFloatingStyle.edgeFade(
      context.appThemeTokens,
      fromBottom: fromBottom,
    ),
  );
}
