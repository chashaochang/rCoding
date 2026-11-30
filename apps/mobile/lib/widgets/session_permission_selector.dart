import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/session_permission_mode.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';

export '../models/session_permission_mode.dart';

Color _sessionPermissionModeColor(
  AppThemeTokens tokens,
  String? permissionMode,
) {
  return switch (normalizeSessionPermissionMode(permissionMode)) {
    'auto' => tokens.primary,
    'full' => tokens.warning,
    _ => tokens.textSecondary,
  };
}

class SessionPermissionShieldIcon extends StatelessWidget {
  const SessionPermissionShieldIcon({
    super.key,
    required this.permissionMode,
    required this.color,
    this.size = 20,
  });

  final String? permissionMode;
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) {
    final normalized = normalizeSessionPermissionMode(permissionMode);
    final innerIcon = switch (normalized) {
      'auto' => Icons.check_rounded,
      'full' => Icons.priority_high_rounded,
      _ => null,
    };
    return SizedBox.square(
      key: ValueKey('session-permission-shield-$normalized'),
      dimension: size,
      child: Stack(
        alignment: Alignment.center,
        children: [
          Icon(Icons.shield_outlined, size: size, color: color),
          if (innerIcon != null)
            Icon(innerIcon, size: size * 0.48, color: color),
        ],
      ),
    );
  }
}

Future<String?> showSessionPermissionModeSheet({
  required BuildContext context,
  required String? permissionMode,
  required bool appliesNextTurn,
  List<String> allowedModes = sessionPermissionModes,
}) {
  final modes = _normalizeAllowedModes(allowedModes);
  if (modes.isEmpty) {
    return Future.value();
  }
  return showAppModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (context) => _SessionPermissionModeSheet(
      permissionMode: _normalizeAllowedPermissionMode(permissionMode, modes),
      appliesNextTurn: appliesNextTurn,
      allowedModes: modes,
    ),
  );
}

class SessionPermissionQuickSelector extends StatelessWidget {
  const SessionPermissionQuickSelector({
    super.key,
    required this.permissionMode,
    required this.enabled,
    required this.supported,
    required this.appliesNextTurn,
    required this.onSelected,
    this.allowedModes = sessionPermissionModes,
  });

  final String? permissionMode;
  final bool enabled;
  final bool supported;
  final bool appliesNextTurn;
  final Future<void> Function(String permissionMode) onSelected;
  final List<String> allowedModes;

  Future<void> _open(BuildContext context) async {
    final selected = await showSessionPermissionModeSheet(
      context: context,
      permissionMode: permissionMode,
      appliesNextTurn: appliesNextTurn,
      allowedModes: allowedModes,
    );
    if (selected == null ||
        selected ==
            _normalizeAllowedPermissionMode(
              permissionMode,
              _normalizeAllowedModes(allowedModes),
            )) {
      return;
    }
    await onSelected(selected);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final modes = _normalizeAllowedModes(allowedModes);
    final normalized = _normalizeAllowedPermissionMode(permissionMode, modes);
    final available = enabled && supported && modes.isNotEmpty;
    final tooltip = supported
        ? '${context.tr('选择权限模式')}：${sessionPermissionModeLabel(normalized)}'
        : context.tr('当前 Provider 的权限由其自身配置管理');
    final foreground = _sessionPermissionModeColor(tokens, normalized);

    return IconButton(
      key: const ValueKey('session-permission-selector'),
      tooltip: tooltip,
      onPressed: available ? () => unawaited(_open(context)) : null,
      constraints: const BoxConstraints.tightFor(width: 36, height: 36),
      padding: EdgeInsets.zero,
      visualDensity: VisualDensity.standard,
      style: const ButtonStyle(tapTargetSize: MaterialTapTargetSize.shrinkWrap),
      splashRadius: 18,
      color: foreground,
      disabledColor: tokens.textMuted.withValues(alpha: 0.55),
      icon: SessionPermissionShieldIcon(
        permissionMode: normalized,
        color: foreground,
        size: 19,
      ),
    );
  }
}

class _SessionPermissionModeSheet extends StatelessWidget {
  const _SessionPermissionModeSheet({
    required this.permissionMode,
    required this.appliesNextTurn,
    required this.allowedModes,
  });

  final String permissionMode;
  final bool appliesNextTurn;
  final List<String> allowedModes;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          0,
          20,
          20 + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.shield_outlined, color: tokens.primary),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      context.tr('权限模式'),
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
              if (appliesNextTurn) ...[
                const SizedBox(height: 8),
                Text(
                  context.tr('将在下一轮任务生效'),
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
                ),
              ],
              const SizedBox(height: 14),
              for (final mode in allowedModes)
                _PermissionModeTile(
                  mode: mode,
                  selected: mode == permissionMode,
                  onTap: () => Navigator.of(context).pop(mode),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

List<String> _normalizeAllowedModes(List<String> modes) {
  final result = <String>[];
  final seen = <String>{};
  for (final mode in modes) {
    final normalized = mode.trim().toLowerCase();
    if (!sessionPermissionModes.contains(normalized) || !seen.add(normalized)) {
      continue;
    }
    result.add(normalized);
  }
  return List.unmodifiable(result);
}

String _normalizeAllowedPermissionMode(String? value, List<String> modes) {
  if (modes.isEmpty) {
    return normalizeSessionPermissionMode(value);
  }
  final normalized = value?.trim().toLowerCase();
  return modes.contains(normalized) ? normalized! : modes.first;
}

class _PermissionModeTile extends StatelessWidget {
  const _PermissionModeTile({
    required this.mode,
    required this.selected,
    required this.onTap,
  });

  final String mode;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final warning = mode == 'full';
    final iconColor = _sessionPermissionModeColor(tokens, mode);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        onTap: onTap,
        borderRadius: AppSettingsStyle.controlRadius,
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            color: selected
                ? (warning ? tokens.warningSoft : tokens.primarySoft)
                : tokens.surfaceSoft,
            borderRadius: AppSettingsStyle.controlRadius,
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SessionPermissionShieldIcon(
                permissionMode: mode,
                color: iconColor,
                size: 20,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      sessionPermissionModeLabel(mode),
                      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                        fontWeight: FontWeight.w800,
                        color: warning ? tokens.warning : tokens.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      sessionPermissionModeDescription(mode),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                width: 20,
                height: 20,
                child: selected
                    ? Icon(
                        Icons.check_rounded,
                        size: 19,
                        color: warning ? tokens.warning : tokens.primary,
                      )
                    : null,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
