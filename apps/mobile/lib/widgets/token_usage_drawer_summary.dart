import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_settings_style.dart';

class TokenUsageDrawerSummary extends StatelessWidget {
  const TokenUsageDrawerSummary({
    super.key,
    required this.data,
    required this.loading,
    required this.onTap,
  });

  final TokenUsageDashboardModel? data;
  final bool loading;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final comparison = data?.comparisonPercent;
    return Material(
      color: tokens.surfaceSoft,
      borderRadius: AppSettingsStyle.controlRadius,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        borderRadius: AppSettingsStyle.controlRadius,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              Icon(Icons.data_usage_rounded, size: 20, color: tokens.primary),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr('今日 Token'),
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(
                        color: tokens.textSecondary,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      data == null
                          ? (loading ? context.tr('加载中') : '--')
                          : formatTokenCount(data!.totalTokens),
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (comparison != null) ...[
                      const SizedBox(height: 4),
                      Text(
                        AppText.tokenUsageYesterdayComparison(comparison),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 4),
              Icon(Icons.chevron_right_rounded, color: tokens.textMuted),
            ],
          ),
        ),
      ),
    );
  }
}

String formatTokenCount(int value) {
  if (value >= 1000000) {
    return '${(value / 1000000).toStringAsFixed(value >= 10000000 ? 0 : 1)}M';
  }
  if (value >= 1000) {
    return '${(value / 1000).toStringAsFixed(value >= 100000 ? 0 : 1)}K';
  }
  return value.toString();
}
