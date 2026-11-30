import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_theme_tokens.dart';
import 'app_floating_bottom_bar.dart';

class SessionDrawerActionBar extends StatelessWidget {
  const SessionDrawerActionBar({
    super.key,
    required this.onCreate,
    this.creating = false,
    required this.onImport,
    required this.onSettings,
    this.importing = false,
  });

  final VoidCallback onCreate;
  final bool creating;
  final VoidCallback onImport;
  final VoidCallback onSettings;
  final bool importing;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return AppFloatingBottomBar(
      key: const ValueKey('session-drawer-primary-actions'),
      child: Row(
        children: [
          Expanded(
            child: Align(
              alignment: Alignment.centerLeft,
              heightFactor: 1,
              child: DecoratedBox(
                decoration: _actionDecoration(tokens, enabled: !creating),
                child: FilledButton(
                  key: const ValueKey('session-drawer-create-session'),
                  onPressed: creating ? null : onCreate,
                  // 按内容收窄，保留触控面积；大字号可自然撑高，不占满侧栏宽度。
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(
                      132,
                      AppFloatingStyle.controlHeight,
                    ),
                    backgroundColor: tokens.surface,
                    foregroundColor: tokens.textPrimary,
                    disabledBackgroundColor: tokens.surfaceSoft,
                    disabledForegroundColor: tokens.textMuted,
                    overlayColor: tokens.primary,
                    elevation: 0,
                    side: BorderSide.none,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    shape: AppFloatingStyle.actionShape,
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.add_rounded,
                        size: 21,
                        color: creating ? tokens.textMuted : tokens.primary,
                      ),
                      const SizedBox(width: 8),
                      Flexible(child: Text(context.tr('新会话'))),
                    ],
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          _FooterIcon(
            actionKey: const ValueKey('session-drawer-import'),
            tooltip: context.tr('导入已有会话'),
            onPressed: importing ? null : onImport,
            icon: importing
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.input_rounded, size: 21),
          ),
          const SizedBox(width: 4),
          _FooterIcon(
            actionKey: const ValueKey('session-drawer-settings'),
            tooltip: context.tr('设置'),
            onPressed: onSettings,
            icon: const Icon(Icons.settings_outlined, size: 21),
          ),
        ],
      ),
    );
  }
}

// 三个侧栏入口共用投影，保持圆形按钮与新会话胶囊的视觉层级一致。
BoxDecoration _actionDecoration(
  AppThemeTokens tokens, {
  required bool enabled,
}) => BoxDecoration(
  borderRadius: BorderRadius.circular(AppLayoutTokens.radiusPill),
  boxShadow: [
    BoxShadow(
      color: tokens.shadow.withValues(alpha: enabled ? 0.06 : 0),
      blurRadius: 12,
      offset: const Offset(0, 3),
    ),
  ],
);

class _FooterIcon extends StatelessWidget {
  const _FooterIcon({
    required this.actionKey,
    required this.tooltip,
    required this.onPressed,
    required this.icon,
  });

  final Key actionKey;
  final String tooltip;
  final VoidCallback? onPressed;
  final Widget icon;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return DecoratedBox(
      decoration: _actionDecoration(tokens, enabled: onPressed != null),
      child: IconButton(
        key: actionKey,
        tooltip: tooltip,
        onPressed: onPressed,
        icon: icon,
        style: IconButton.styleFrom(
          minimumSize: const Size.square(AppFloatingStyle.controlHeight),
          maximumSize: const Size.square(AppFloatingStyle.controlHeight),
          padding: EdgeInsets.zero,
          foregroundColor: tokens.textSecondary,
          backgroundColor: tokens.surface,
          disabledForegroundColor: tokens.textMuted,
          disabledBackgroundColor: tokens.surfaceSoft,
          overlayColor: tokens.primary,
          elevation: 0,
          side: BorderSide.none,
          shape: const CircleBorder(),
        ),
      ),
    );
  }
}
