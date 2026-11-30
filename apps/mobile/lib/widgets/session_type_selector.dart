import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/session_type.dart';
import '../theme/app_theme_tokens.dart';

class SessionTypeSelector extends StatelessWidget {
  const SessionTypeSelector({
    super.key,
    required this.selected,
    required this.assistantSupported,
    required this.enabled,
    required this.onChanged,
    this.assistantUnavailableReason,
    this.compact = false,
  });

  final SessionType selected;
  final bool assistantSupported;
  final bool enabled;
  final ValueChanged<SessionType> onChanged;
  final String? assistantUnavailableReason;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final selector = SegmentedButton<SessionType>(
      key: const ValueKey('session-type-selector'),
      style: ButtonStyle(
        // 视觉收紧到小型分段按钮，透明点击区域仍保留移动端触控空间。
        visualDensity: VisualDensity.standard,
        tapTargetSize: MaterialTapTargetSize.padded,
        minimumSize: WidgetStatePropertyAll(Size(0, compact ? 32 : 34)),
        padding: const WidgetStatePropertyAll(
          EdgeInsets.symmetric(horizontal: 10),
        ),
        textStyle: WidgetStatePropertyAll(
          Theme.of(
            context,
          ).textTheme.labelMedium?.copyWith(fontWeight: FontWeight.w500),
        ),
        side: const WidgetStatePropertyAll(BorderSide.none),
        shape: const WidgetStatePropertyAll(
          RoundedRectangleBorder(
            borderRadius: BorderRadius.all(Radius.circular(8)),
          ),
        ),
        backgroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? tokens.accentSoft
              : Colors.transparent,
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? tokens.textMuted
              : states.contains(WidgetState.selected)
              ? tokens.accent
              : tokens.textSecondary,
        ),
      ),
      segments: [
        ButtonSegment<SessionType>(
          value: SessionType.development,
          icon: const Icon(Icons.terminal_rounded, size: 16),
          label: Text(context.tr('研发会话')),
          enabled: enabled,
        ),
        ButtonSegment<SessionType>(
          value: SessionType.assistant,
          icon: const Icon(Icons.chat_bubble_outline_rounded, size: 16),
          label: Text(context.tr('日常助手')),
          enabled: enabled && assistantSupported,
        ),
      ],
      selected: {selected},
      onSelectionChanged: enabled
          ? (values) {
              final value = values.first;
              if (value == SessionType.assistant && !assistantSupported) {
                return;
              }
              onChanged(value);
            }
          : null,
      showSelectedIcon: false,
    );

    final unavailableReason = assistantUnavailableReason?.trim();
    if (assistantSupported ||
        unavailableReason == null ||
        unavailableReason.isEmpty) {
      return selector;
    }
    return Tooltip(message: unavailableReason, child: selector);
  }
}
