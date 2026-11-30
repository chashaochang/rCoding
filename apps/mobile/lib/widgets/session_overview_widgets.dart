import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_settings_style.dart';

class SessionOverviewSection extends StatelessWidget {
  const SessionOverviewSection({
    super.key,
    required this.title,
    required this.child,
    this.subtitle,
  });

  final String title;
  final String? subtitle;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: context.appThemeTokens.surfaceSoft,
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 12,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                title,
                style: textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (subtitle != null)
                Text(
                  subtitle!,
                  style: textTheme.bodySmall?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 16),
          child,
        ],
      ),
    );
  }
}

class SessionOverviewMetricData {
  const SessionOverviewMetricData({
    required this.icon,
    required this.label,
    required this.value,
    this.highlight = false,
  });

  final IconData icon;
  final String label;
  final String value;
  final bool highlight;
}

class SessionOverviewMetricGrid extends StatelessWidget {
  const SessionOverviewMetricGrid({super.key, required this.metrics});

  final List<SessionOverviewMetricData> metrics;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      key: const ValueKey('session-overview-metric-grid'),
      builder: (context, constraints) {
        final columns =
            constraints.maxWidth <
                280 * MediaQuery.textScalerOf(context).scale(1)
            ? 1
            : 2;
        final width = (constraints.maxWidth - (columns - 1) * 8) / columns;
        return Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final metric in metrics)
              SizedBox(
                width: width,
                child: SessionOverviewMetricCard(metric: metric),
              ),
          ],
        );
      },
    );
  }
}

class SessionUsageOverview extends StatelessWidget {
  const SessionUsageOverview({
    super.key,
    required this.currentValue,
    required this.totalValue,
    required this.inputOutputValue,
    required this.cacheReasoningValue,
    required this.contextLimitValue,
  });

  final String currentValue;
  final String totalValue;
  final String inputOutputValue;
  final String cacheReasoningValue;
  final String contextLimitValue;

  @override
  Widget build(BuildContext context) {
    return Column(
      key: const ValueKey('session-usage-overview'),
      children: [
        SessionOverviewMetricGrid(
          metrics: [
            SessionOverviewMetricData(
              icon: Icons.bolt_outlined,
              label: context.tr('本轮'),
              value: currentValue,
            ),
            SessionOverviewMetricData(
              icon: Icons.data_usage,
              label: context.tr('总用量'),
              value: totalValue,
            ),
          ],
        ),
        const SizedBox(height: 8),
        _UsageDetailPanel(
          rows: [
            _UsageDetailRowData(
              icon: Icons.swap_vert,
              label: context.tr('输入 / 输出'),
              value: inputOutputValue,
            ),
            _UsageDetailRowData(
              icon: Icons.memory_outlined,
              label: context.tr('缓存 / 推理'),
              value: cacheReasoningValue,
            ),
            _UsageDetailRowData(
              icon: Icons.window_outlined,
              label: context.tr('Context 上限'),
              value: contextLimitValue,
            ),
          ],
        ),
      ],
    );
  }
}

class SessionOverviewMetricCard extends StatelessWidget {
  const SessionOverviewMetricCard({super.key, required this.metric});

  final SessionOverviewMetricData metric;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    final accentColor = metric.highlight ? tokens.warning : colorScheme.primary;

    return Container(
      key: const ValueKey('session-overview-metric-card'),
      constraints: const BoxConstraints(minHeight: 74),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tokens.surface,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Icon(
            metric.icon,
            size: 17,
            color: metric.highlight
                ? accentColor
                : colorScheme.onSurfaceVariant,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  metric.value,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: metric.highlight ? accentColor : null,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  metric.label,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.bodySmall,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class SessionMetaRow extends StatelessWidget {
  const SessionMetaRow({
    super.key,
    required this.icon,
    required this.label,
    required this.value,
    this.maxLines = 2,
    this.selectable = false,
    this.trailing,
  });

  final IconData icon;
  final String label;
  final String value;
  final int? maxLines;
  final bool selectable;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 18, color: colorScheme.primary),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: textTheme.labelMedium?.copyWith(
                  color: colorScheme.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 2),
              if (selectable)
                SelectableText(
                  value,
                  maxLines: maxLines,
                  style: textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                    height: 1.35,
                  ),
                )
              else
                Text(
                  value,
                  maxLines: maxLines,
                  overflow: maxLines == null
                      ? TextOverflow.visible
                      : TextOverflow.ellipsis,
                  style: textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                    height: 1.35,
                  ),
                ),
            ],
          ),
        ),
        if (trailing != null) ...[const SizedBox(width: 6), trailing!],
      ],
    );
  }
}

class PromptPreviewBox extends StatelessWidget {
  const PromptPreviewBox({super.key, required this.prompt});

  final String prompt;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            context.tr('任务描述'),
            style: textTheme.labelMedium?.copyWith(
              color: colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            prompt,
            maxLines: 6,
            overflow: TextOverflow.ellipsis,
            style: textTheme.bodyMedium?.copyWith(height: 1.42),
          ),
        ],
      ),
    );
  }
}

class _UsageDetailPanel extends StatelessWidget {
  const _UsageDetailPanel({required this.rows});

  final List<_UsageDetailRowData> rows;

  @override
  Widget build(BuildContext context) {
    return Container(
      key: const ValueKey('session-usage-detail-panel'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: context.appThemeTokens.surface,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Column(
        children: [
          for (var index = 0; index < rows.length; index++) ...[
            if (index > 0) const SizedBox(height: 12),
            _UsageDetailRow(row: rows[index]),
          ],
        ],
      ),
    );
  }
}

class _UsageDetailRowData {
  const _UsageDetailRowData({
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;
}

class _UsageDetailRow extends StatelessWidget {
  const _UsageDetailRow({required this.row});

  final _UsageDetailRowData row;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

    final label = Text(
      row.label,
      style: textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant),
    );
    final value = Text(
      row.value,
      style: textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w700),
    );
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(row.icon, size: 16, color: colorScheme.primary),
        const SizedBox(width: 8),
        Expanded(
          child: LayoutBuilder(
            builder: (context, constraints) {
              if (constraints.maxWidth <
                  240 * MediaQuery.textScalerOf(context).scale(1)) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [label, const SizedBox(height: 4), value],
                );
              }
              return Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(child: label),
                  const SizedBox(width: 12),
                  Flexible(child: value),
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}
