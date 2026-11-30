import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import 'token_usage_drawer_summary.dart';

class TokenUsageSessionRanking extends StatelessWidget {
  const TokenUsageSessionRanking({
    super.key,
    required this.sessions,
    required this.onOpenSession,
  });

  final List<TokenUsageSessionRankModel> sessions;
  final ValueChanged<String>? onOpenSession;

  @override
  Widget build(BuildContext context) {
    final visible = sessions.take(5).toList(growable: false);
    if (visible.isEmpty) {
      return Text(
        context.tr('这个周期还没有可展示的会话消耗。'),
        style: TextStyle(color: context.appThemeTokens.textMuted),
      );
    }
    final maxTokens = visible.first.tokens.clamp(1, 1 << 62);
    return Column(
      children: [
        for (var index = 0; index < visible.length; index += 1)
          _RankingRow(
            index: index,
            session: visible[index],
            ratio: visible[index].tokens / maxTokens,
            onTap: onOpenSession == null
                ? null
                : () => onOpenSession!(visible[index].sessionId),
          ),
      ],
    );
  }
}

class TokenUsageRankingList extends StatelessWidget {
  const TokenUsageRankingList({
    super.key,
    required this.rankings,
    this.onOpenSession,
  });

  final List<TokenUsageRankingModel> rankings;
  final ValueChanged<String>? onOpenSession;

  @override
  Widget build(BuildContext context) {
    final visible = rankings.take(5).toList(growable: false);
    if (visible.isEmpty) {
      return Text(
        context.tr('这个周期还没有可展示的排行。'),
        style: TextStyle(color: context.appThemeTokens.textMuted),
      );
    }
    final maxTokens = visible.first.tokens.clamp(1, 1 << 62);
    return Column(
      children: [
        for (var index = 0; index < visible.length; index += 1)
          _GenericRankingRow(
            index: index,
            row: visible[index],
            ratio: visible[index].tokens / maxTokens,
            onTap: visible[index].sessionId == null || onOpenSession == null
                ? null
                : () => onOpenSession!(visible[index].sessionId!),
          ),
      ],
    );
  }
}

class _GenericRankingRow extends StatelessWidget {
  const _GenericRankingRow({
    required this.index,
    required this.row,
    required this.ratio,
    required this.onTap,
  });
  final int index;
  final TokenUsageRankingModel row;
  final double ratio;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 16),
        child: Row(
          children: [
            SizedBox(
              width: 28,
              child: Text('${index + 1}', textAlign: TextAlign.center),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          row.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          formatTokenCount(row.tokens),
                          textAlign: TextAlign.end,
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  LinearProgressIndicator(
                    value: ratio.clamp(0, 1),
                    minHeight: 6,
                    borderRadius: BorderRadius.circular(3),
                    backgroundColor: tokens.border.withValues(alpha: 0.4),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    row.count > 1
                        ? '${row.sublabel} · ${AppText.tokenUsageSessionCount(row.count)}'
                        : row.sublabel,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(
                      context,
                    ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _RankingRow extends StatelessWidget {
  const _RankingRow({
    required this.index,
    required this.session,
    required this.ratio,
    required this.onTap,
  });

  final int index;
  final TokenUsageSessionRankModel session;
  final double ratio;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 16),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 28,
              child: Text('${index + 1}', textAlign: TextAlign.center),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          session.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          formatTokenCount(session.tokens),
                          textAlign: TextAlign.end,
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 7),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(3),
                    child: SizedBox(
                      height: 6,
                      child: LinearProgressIndicator(
                        value: ratio.clamp(0, 1),
                        backgroundColor: tokens.border.withValues(alpha: 0.45),
                        valueColor: AlwaysStoppedAnimation<Color>(
                          index == 0 ? tokens.primary : tokens.accent,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    session.workspacePath,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(
                      context,
                    ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
