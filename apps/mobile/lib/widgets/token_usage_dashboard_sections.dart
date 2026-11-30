import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import 'settings_surface.dart';
import 'token_usage_drawer_summary.dart';
import 'token_usage_metrics_grid.dart';

class TokenUsageSummaryCard extends StatelessWidget {
  const TokenUsageSummaryCard({
    super.key,
    required this.data,
    required this.period,
  });
  final TokenUsageDashboardModel data;
  final TokenUsagePeriod period;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final comparison = data.comparisonPercent;
    return SettingsSurface(
      key: const ValueKey('token-usage-summary-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            formatTokenCount(data.totalTokens),
            semanticsLabel: AppText.tokenCountSemantics(data.totalTokens),
            style: Theme.of(context).textTheme.headlineLarge?.copyWith(
              fontWeight: FontWeight.w600,
              color: tokens.textPrimary,
            ),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 16,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                period == TokenUsagePeriod.today
                    ? context.tr('今日消耗')
                    : period == TokenUsagePeriod.sevenDays
                    ? context.tr('近 7 天消耗')
                    : context.tr('累计消耗'),
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
              ),
              if (comparison != null && period != TokenUsagePeriod.all)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.surfaceSoft,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    AppText.tokenUsagePeriodComparison(comparison),
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.textSecondary,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 24),
          TokenUsageMetricsGrid(metrics: data.metrics),
        ],
      ),
    );
  }
}

class TokenUsageSection extends StatelessWidget {
  const TokenUsageSection({
    super.key,
    required this.title,
    required this.children,
    this.detail,
  });
  final String title;
  final String? detail;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => SettingsSurface(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          title,
          style: Theme.of(
            context,
          ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
        ),
        if (detail != null && detail!.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(
            detail!,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: context.appThemeTokens.textMuted,
            ),
          ),
        ],
        const SizedBox(height: 20),
        ...children,
      ],
    ),
  );
}
