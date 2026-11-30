import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_sheet_content.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';

Future<bool?> showSessionMemoryModeSheet({
  required BuildContext context,
  required bool enabled,
}) {
  return showAppModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (context) => _SessionMemoryModeSheet(enabled: enabled),
  );
}

class _SessionMemoryModeSheet extends StatefulWidget {
  const _SessionMemoryModeSheet({required this.enabled});

  final bool enabled;

  @override
  State<_SessionMemoryModeSheet> createState() =>
      _SessionMemoryModeSheetState();
}

class _SessionMemoryModeSheetState extends State<_SessionMemoryModeSheet> {
  late bool _enabled = widget.enabled;

  @override
  Widget build(BuildContext context) {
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
              AppSheetHeader(
                title: context.tr('本会话记忆'),
                subtitle: context.tr('开启后，本会话可以使用已有记忆，也可以参与后续记忆整理。'),
                padding: EdgeInsets.zero,
              ),
              const SizedBox(height: 8),
              Text(
                context.tr('空间记忆总开关关闭时，本设置不会生效。'),
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 12),
              Material(
                color: context.appThemeTokens.surfaceSoft,
                borderRadius: AppSettingsStyle.controlRadius,
                child: SwitchListTile.adaptive(
                  key: const ValueKey('session-memory-mode-switch'),
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 6,
                  ),
                  title: Text(context.tr('本会话使用记忆')),
                  value: _enabled,
                  onChanged: (value) => setState(() => _enabled = value),
                ),
              ),
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  key: const ValueKey('apply-session-memory-mode'),
                  onPressed: () => Navigator.of(context).pop(_enabled),
                  child: Text(context.tr('应用')),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
