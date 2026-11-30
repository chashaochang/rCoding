import 'package:flutter/material.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../settings_surface.dart';

/// 定时任务只使用这几种文字角色，次级信息不再大于名称和分区标题。
abstract final class ScheduleType {
  static TextStyle title(BuildContext c) => _style(c, 18, FontWeight.w600);
  static TextStyle item(BuildContext c) => _style(c, 16, FontWeight.w600);
  static TextStyle section(BuildContext c) => _style(c, 14, FontWeight.w600);
  static TextStyle body(BuildContext c) => _style(c, 14, FontWeight.w400);
  static TextStyle secondary(BuildContext c) => _style(
    c,
    13,
    FontWeight.w400,
  ).copyWith(color: c.appThemeTokens.textSecondary);
  static TextStyle meta(BuildContext c) => _style(
    c,
    12,
    FontWeight.w400,
  ).copyWith(color: c.appThemeTokens.textMuted);
  static TextStyle _style(BuildContext c, double size, FontWeight weight) =>
      Theme.of(c).textTheme.bodyMedium!.copyWith(
        fontSize: size,
        fontWeight: weight,
        height: 1.5,
        color: c.appThemeTokens.textPrimary,
      );
}

class ScheduleSection extends StatelessWidget {
  const ScheduleSection({
    super.key,
    this.title,
    required this.children,
    this.trailing,
  });
  final String? title;
  final List<Widget> children;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 24),
    child: SettingsSurface(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (title != null) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(title!, style: ScheduleType.section(context)),
                  ),
                ),
                if (trailing != null) ...[const SizedBox(width: 8), trailing!],
              ],
            ),
            const SizedBox(height: 16),
          ],
          ...children,
        ],
      ),
    ),
  );
}

class ScheduleDisclosure extends StatelessWidget {
  const ScheduleDisclosure({
    super.key,
    required this.title,
    required this.children,
    this.summary,
    this.summaryColor,
  });
  final String title;
  final String? summary;
  final Color? summaryColor;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: ExpansionTile(
      tilePadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
      title: Text(title, style: ScheduleType.section(context)),
      subtitle: summary == null
          ? null
          : Text(
              summary!,
              style: ScheduleType.secondary(
                context,
              ).copyWith(color: summaryColor),
            ),
      children: children,
    ),
  );
}

class ScheduleSelectRow extends StatelessWidget {
  const ScheduleSelectRow({
    super.key,
    required this.label,
    required this.value,
    this.onTap,
    this.icon,
  });
  final String label, value;
  final VoidCallback? onTap;
  final IconData? icon;
  @override
  Widget build(BuildContext context) => Material(
    color: context.appThemeTokens.surfaceSoft,
    borderRadius: AppSettingsStyle.controlRadius,
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              if (icon != null) ...[
                Icon(
                  icon,
                  size: 20,
                  color: context.appThemeTokens.textSecondary,
                ),
                const SizedBox(width: 12),
              ],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(label, style: ScheduleType.section(context)),
                    const SizedBox(height: 4),
                    Text(value, style: ScheduleType.secondary(context)),
                  ],
                ),
              ),
              if (onTap != null) ...[
                const SizedBox(width: 8),
                Icon(
                  Icons.expand_more_rounded,
                  size: 20,
                  color: context.appThemeTokens.textMuted,
                ),
              ],
            ],
          ),
        ),
      ),
    ),
  );
}
