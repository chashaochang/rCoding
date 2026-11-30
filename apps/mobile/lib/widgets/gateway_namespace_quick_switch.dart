import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/gateway_namespace.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_theme_tokens.dart';

export 'gateway_namespace_quick_switch_menu.dart';

class GatewayNamespaceQuickSwitchButton extends StatelessWidget {
  const GatewayNamespaceQuickSwitchButton({
    super.key,
    required this.namespace,
    required this.enabled,
    required this.onPressed,
  });

  final GatewayNamespace namespace;
  final bool enabled;
  final ValueChanged<BuildContext> onPressed;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Tooltip(
      message: '${context.tr('切换空间')} · ${namespace.name}',
      child: TextButton(
        key: const ValueKey('gateway-namespace-quick-switch'),
        onPressed: enabled ? () => onPressed(context) : null,
        style: TextButton.styleFrom(
          foregroundColor: tokens.textPrimary,
          disabledForegroundColor: tokens.textMuted,
          backgroundColor: tokens.surface,
          side: BorderSide.none,
          overlayColor: tokens.textPrimary,
          minimumSize: const Size(48, AppFloatingStyle.controlHeight),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          alignment: Alignment.centerLeft,
          shape: AppFloatingStyle.actionShape,
        ),
        child: Row(
          children: [
            Icon(Icons.layers_outlined, size: 18, color: tokens.textMuted),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                namespace.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelLarge?.copyWith(
                  color: enabled ? tokens.textPrimary : tokens.textMuted,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            const SizedBox(width: 4),
            Icon(
              Icons.keyboard_arrow_down_rounded,
              size: 19,
              color: tokens.textMuted,
            ),
          ],
        ),
      ),
    );
  }
}
