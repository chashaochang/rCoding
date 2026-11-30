import 'package:flutter/material.dart';

import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';

/// 有限选项的胶囊选择。空间不足时纵排，保留完整标签与触控面积。
class SettingsSegmentedControl<T> extends StatelessWidget {
  const SettingsSegmentedControl({
    super.key,
    required this.segments,
    required this.selected,
    required this.onSelectionChanged,
  });

  final List<ButtonSegment<T>> segments;
  final Set<T> selected;
  final ValueChanged<Set<T>>? onSelectionChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Material(
      color: tokens.surfaceSoft,
      borderRadius: AppSettingsStyle.panelRadius,
      child: Padding(
        padding: const EdgeInsets.all(4),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final scale = MediaQuery.textScalerOf(context).scale(1);
            final count = constraints.maxWidth / segments.length >= 80 * scale
                ? segments.length
                : 1;
            final width = (constraints.maxWidth - (count - 1) * 4) / count;
            return Wrap(
              spacing: 4,
              runSpacing: 4,
              children: [
                for (final segment in segments)
                  SizedBox(
                    width: width,
                    child: Semantics(
                      selected: selected.contains(segment.value),
                      child: TextButton(
                        onPressed: segment.enabled && onSelectionChanged != null
                            ? () => onSelectionChanged!({segment.value})
                            : null,
                        style: TextButton.styleFrom(
                          backgroundColor: selected.contains(segment.value)
                              ? tokens.surface
                              : Colors.transparent,
                          foregroundColor: selected.contains(segment.value)
                              ? tokens.textPrimary
                              : tokens.textSecondary,
                          shape: const StadiumBorder(),
                          minimumSize: const Size(48, 48),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 12,
                          ),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                        child: DefaultTextStyle.merge(
                          textAlign: TextAlign.center,
                          child:
                              segment.label ??
                              segment.icon ??
                              const SizedBox.shrink(),
                        ),
                      ),
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}
