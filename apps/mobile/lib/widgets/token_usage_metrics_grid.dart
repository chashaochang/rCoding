import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import 'token_usage_drawer_summary.dart';

class TokenUsageMetricsGrid extends StatelessWidget {
  const TokenUsageMetricsGrid({super.key, required this.metrics});

  final TokenUsageMetricsModel metrics;

  @override
  Widget build(BuildContext context) {
    final items = [
      _Metric(context.tr('活跃会话'), '${metrics.activeSessions}'),
      _Metric(
        context.tr('平均每会话'),
        formatTokenCount(metrics.averageTokensPerSession),
      ),
      _Metric(
        context.tr('峰值时段'),
        '${metrics.peakLabel} · ${formatTokenCount(metrics.peakTokens)}',
      ),
      _Metric(
        context.tr('单会话中位数'),
        formatTokenCount(metrics.medianTokensPerSession),
      ),
      _Metric(
        context.tr('缓存命中'),
        '${metrics.cacheHitRate.toStringAsFixed(1)}%',
      ),
      _Metric(context.tr('输出占比'), '${metrics.outputRate.toStringAsFixed(1)}%'),
    ];
    return LayoutBuilder(
      builder: (context, constraints) {
        final textScale = MediaQuery.textScalerOf(context).scale(1);
        final columns = constraints.maxWidth >= 350 && textScale <= 1.25
            ? 3
            : (constraints.maxWidth >= 220 && textScale <= 1.4 ? 2 : 1);
        const spacing = 8.0;
        final width =
            (constraints.maxWidth - spacing * (columns - 1)) / columns;
        return Wrap(
          spacing: spacing,
          runSpacing: spacing,
          children: items
              .map(
                (item) => SizedBox(
                  width: width,
                  child: _MetricCell(item: item),
                ),
              )
              .toList(growable: false),
        );
      },
    );
  }
}

class _MetricCell extends StatelessWidget {
  const _MetricCell({required this.item});
  final _Metric item;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Semantics(
      label: '${item.label}: ${item.value}',
      child: Container(
        constraints: const BoxConstraints(minHeight: 60),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: tokens.surfaceSoft,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              item.label,
              style: Theme.of(
                context,
              ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
            ),
            const SizedBox(height: 4),
            Text(
              item.value,
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
            ),
          ],
        ),
      ),
    );
  }
}

class TokenUsageEfficiencySummary extends StatelessWidget {
  const TokenUsageEfficiencySummary({
    super.key,
    required this.metrics,
    required this.cachedTokens,
  });

  final TokenUsageMetricsModel metrics;
  final int cachedTokens;

  @override
  Widget build(BuildContext context) {
    final rows = [
      (context.tr('缓存节省'), formatTokenCount(cachedTokens)),
      (context.tr('单会话中位数'), formatTokenCount(metrics.medianTokensPerSession)),
      (context.tr('Top 3 占比'), '${metrics.topThreeRate.toStringAsFixed(1)}%'),
    ];
    return Column(
      children: rows
          .map(
            (row) => Container(
              constraints: const BoxConstraints(minHeight: 48),
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Row(
                children: [
                  Expanded(child: Text(row.$1)),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Text(
                      row.$2,
                      textAlign: TextAlign.end,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
          )
          .toList(growable: false),
    );
  }
}

class _Metric {
  const _Metric(this.label, this.value);
  final String label;
  final String value;
}
