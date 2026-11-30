import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/provider_quota_summary.dart';
import '../models/provider_usage.dart';
import '../services/gateway_api.dart';
import '../theme/app_theme_tokens.dart';
import 'provider_icon.dart';

/// 浮窗与设置子页共用的按需额度加载控制器（含请求序号防乱序覆盖）。
class ProviderQuotaSummaryController extends ChangeNotifier {
  ProviderQuotaSummaryController({
    required this.config,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;

  ProviderQuotaSummaryModel? summary;
  bool loading = true;
  String? error;
  int _requestSeq = 0;
  bool _disposed = false;

  Future<void> load({bool refresh = true}) async {
    final seq = ++_requestSeq;
    loading = true;
    error = null;
    if (!_disposed) {
      notifyListeners();
    }
    try {
      final result = await gatewayApi.fetchProviderQuotaSummary(
        config,
        refresh: refresh,
      );
      if (_disposed || seq != _requestSeq) return;
      summary = result;
      loading = false;
      notifyListeners();
    } catch (err) {
      if (_disposed || seq != _requestSeq) return;
      loading = false;
      error = err.toString().replaceFirst('Exception: ', '');
      notifyListeners();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}

/// 过滤掉不限额的兼容服务条目，仅展示有限额度与需关注的 Provider。
List<ProviderQuotaSummaryItem> filterVisibleQuotaItems(
  List<ProviderQuotaSummaryItem> items,
) {
  return items
      .where(
        (item) =>
            !(item.kind == 'balance' && item.balance?.unlimited == true),
      )
      .toList(growable: false);
}

class ProviderQuotaCard extends StatelessWidget {
  const ProviderQuotaCard({
    super.key,
    required this.item,
    this.compact = false,
  });

  final ProviderQuotaSummaryItem item;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final badgeText = switch (item.kind) {
      'rate-limits' => item.planType ?? 'Codex',
      'balance' => context.tr('余额'),
      'antigravity' =>
        item.antigravity?.tierName ??
            (item.antigravity?.version != null
                ? 'v${item.antigravity!.version}'
                : 'agy'),
      _ => context.tr('未就绪'),
    };
    final accountSubtitle = switch (item.kind) {
      'rate-limits' => item.email,
      'antigravity' => [
        if (item.antigravity?.accountLabel != null)
          item.antigravity!.accountLabel!,
        if (item.antigravity?.tierName != null &&
            item.antigravity?.version != null)
          'v${item.antigravity!.version}',
      ].join(' · '),
      _ => null,
    };
    final brandKey = switch (item.providerType) {
      'codex' => 'openai',
      'antigravity' => 'antigravity',
      _ => item.providerType,
    };

    return Container(
      padding: EdgeInsets.all(compact ? 10 : 14),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(compact ? 10 : 14),
        border: Border.all(
          color: tokens.border.withValues(alpha: compact ? 0.8 : 0.9),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              ProviderBrandMark(brandKey: brandKey, size: compact ? 15 : 18),
              SizedBox(width: compact ? 6 : 8),
              Expanded(
                child: Text(
                  item.providerName.isNotEmpty
                      ? item.providerName
                      : item.providerId,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style:
                      (compact ? textTheme.bodySmall : textTheme.titleSmall)
                          ?.copyWith(
                            fontWeight: FontWeight.w700,
                            color: tokens.textPrimary,
                          ),
                ),
              ),
              SizedBox(width: compact ? 6 : 8),
              Container(
                padding: EdgeInsets.symmetric(
                  horizontal: compact ? 6 : 8,
                  vertical: compact ? 1.5 : 2,
                ),
                decoration: BoxDecoration(
                  color: tokens.surface,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(
                    color: tokens.border.withValues(alpha: 0.75),
                  ),
                ),
                child: Text(
                  badgeText,
                  style: textTheme.labelSmall?.copyWith(
                    fontSize: compact ? 10.5 : 11,
                    color: tokens.textSecondary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
          if (accountSubtitle != null && accountSubtitle.isNotEmpty) ...[
            SizedBox(height: compact ? 3 : 4),
            Text(
              accountSubtitle,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: (compact ? textTheme.labelSmall : textTheme.bodySmall)
                  ?.copyWith(color: tokens.textMuted),
            ),
          ],
          SizedBox(height: compact ? 8 : 10),
          _buildContent(context),
        ],
      ),
    );
  }

  Widget _buildContent(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final noteStyle = (compact ? textTheme.labelSmall : textTheme.bodySmall)
        ?.copyWith(color: tokens.textMuted);

    if (item.error != null) {
      return Text(
        context.tr(item.error!),
        style: (compact ? textTheme.labelSmall : textTheme.bodySmall)?.copyWith(
          color: tokens.danger,
        ),
      );
    }

    if (item.kind == 'rate-limits') {
      if (item.windows.isEmpty) {
        return Text(context.tr('已登录，暂无窗口限额数据'), style: noteStyle);
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < item.windows.length; i++)
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : (compact ? 6 : 8)),
              child: _QuotaMeterRow(
                label: _rateWindowLabel(context, item.windows[i]),
                usedPercent: item.windows[i].usedPercent,
                resetAt: item.windows[i].resetsAt,
                compact: compact,
              ),
            ),
        ],
      );
    }

    if (item.kind == 'balance' && item.balance != null) {
      final snap = item.balance!;
      final text = snap.unlimited
          ? context.tr('不限额')
          : '${context.tr('剩余')} ${_formatBalanceAmount(snap, snap.remaining)} / ${_formatBalanceAmount(snap, snap.limit)}';
      return Text(
        text,
        style: (compact ? textTheme.bodySmall : textTheme.bodyMedium)?.copyWith(
          fontWeight: FontWeight.w700,
          color: tokens.textPrimary,
        ),
      );
    }

    if (item.kind == 'antigravity' && item.antigravity != null) {
      final agy = item.antigravity!;
      if (agy.groups.isEmpty) {
        return Text(
          context.tr(agy.note ?? '请先完成官方授权登录或配置额度查询'),
          style: noteStyle,
        );
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var g = 0; g < agy.groups.length; g++) ...[
            if (g > 0) SizedBox(height: compact ? 8 : 10),
            if (agy.groups[g].name.isNotEmpty) ...[
              Text(
                agy.groups[g].name,
                style:
                    (compact ? textTheme.labelSmall : textTheme.labelMedium)
                        ?.copyWith(
                          color: tokens.textSecondary,
                          fontWeight: FontWeight.w700,
                        ),
              ),
              SizedBox(height: compact ? 4 : 6),
            ],
            for (var b = 0; b < agy.groups[g].buckets.length; b++)
              Padding(
                padding: EdgeInsets.only(top: b == 0 ? 0 : (compact ? 6 : 8)),
                child: _QuotaMeterRow(
                  label: _antigravityBucketLabel(
                    context,
                    agy.groups[g].buckets[b],
                  ),
                  usedPercent: agy.groups[g].buckets[b].usedPercent,
                  remainingPercentOverride:
                      agy.groups[g].buckets[b].remainingPercent,
                  resetAt: agy.groups[g].buckets[b].resetTime,
                  fullWhenHundredRemaining: true,
                  compact: compact,
                ),
              ),
          ],
        ],
      );
    }

    return Text(context.tr('请先完成官方授权登录或配置额度查询'), style: noteStyle);
  }
}

class _QuotaMeterRow extends StatelessWidget {
  const _QuotaMeterRow({
    required this.label,
    required this.usedPercent,
    required this.compact,
    this.remainingPercentOverride,
    this.resetAt,
    this.fullWhenHundredRemaining = false,
  });

  final String label;
  final double usedPercent;
  final bool compact;
  final double? remainingPercentOverride;
  final DateTime? resetAt;
  final bool fullWhenHundredRemaining;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final used = usedPercent.round().clamp(0, 100);
    final remaining =
        remainingPercentOverride?.round().clamp(0, 100) ?? (100 - used);
    final resetText = _formatQuotaResetCountdown(resetAt);
    final rightLabel = resetText.isNotEmpty
        ? '${context.tr('重置')} $resetText'
        : (fullWhenHundredRemaining && remaining >= 100
              ? context.tr('满额')
              : '$used%');
    final fillColor = used >= 90
        ? tokens.danger
        : used >= 75
        ? tokens.warning
        : tokens.primary;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                '$label · ${context.tr('剩余')} $remaining%',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style:
                    (compact ? textTheme.labelSmall : textTheme.bodySmall)
                        ?.copyWith(
                          color: tokens.textSecondary,
                          fontWeight: FontWeight.w600,
                        ),
              ),
            ),
            const SizedBox(width: 6),
            Text(
              rightLabel,
              style: textTheme.labelSmall?.copyWith(
                fontSize: compact ? 10.5 : 11,
                color: tokens.textMuted,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ),
        SizedBox(height: compact ? 4 : 5),
        ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: SizedBox(
            height: compact ? 4.5 : 6,
            child: LinearProgressIndicator(
              value: (used / 100).clamp(0.0, 1.0),
              backgroundColor: tokens.border.withValues(alpha: 0.7),
              valueColor: AlwaysStoppedAnimation<Color>(fillColor),
            ),
          ),
        ),
      ],
    );
  }
}

String _rateWindowLabel(
  BuildContext context,
  ProviderQuotaRateLimitWindow window,
) {
  final mins = window.windowDurationMins;
  if (mins != null && mins > 0) {
    if (mins >= 1440) {
      return '${(mins / 1440).round()}d';
    }
    return '${(mins / 60).round()}h';
  }
  return window.period == 'primary'
      ? context.tr('主窗口')
      : context.tr('次窗口');
}

String _antigravityBucketLabel(
  BuildContext context,
  ProviderQuotaAntigravityBucket bucket,
) {
  if (bucket.window == 'weekly') {
    return context.tr('周额度');
  }
  if (bucket.window == '5h') {
    return '5h';
  }
  if (bucket.window.isNotEmpty) {
    return bucket.window;
  }
  return bucket.name;
}

String _formatQuotaResetCountdown(DateTime? resetsAt) {
  if (resetsAt == null) return '';
  final diffMin = resetsAt
      .difference(DateTime.now())
      .inMinutes
      .clamp(0, 1000000);
  if (diffMin < 60) return '${diffMin}m';
  final hours = diffMin ~/ 60;
  final mins = diffMin % 60;
  if (hours < 24) return mins > 0 ? '${hours}h ${mins}m' : '${hours}h';
  final days = hours ~/ 24;
  return '${days}d ${hours % 24}h';
}

String _formatBalanceAmount(
  ProviderQuotaBalanceSnapshot snap,
  double? value,
) {
  if (value == null || !value.isFinite) return '--';
  if (snap.unit == ProviderUsageUnit.tokens) {
    return '${value.round()} tokens';
  }
  final symbol = snap.unitSymbol ?? (snap.unit == ProviderUsageUnit.cny ? '¥' : r'$');
  return '$symbol${value.toStringAsFixed(2)}';
}
