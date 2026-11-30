import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../widgets/settings_segmented_control.dart';
import '../widgets/token_usage_dashboard_sections.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/token_usage_dashboard.dart';
import '../services/token_usage_dashboard_service.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/token_usage_breakdown_chart.dart';
import '../widgets/token_usage_metrics_grid.dart';
import '../widgets/token_usage_session_ranking.dart';
import '../widgets/token_usage_trend_chart.dart';

class TokenUsageDashboardScreen extends StatefulWidget {
  const TokenUsageDashboardScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.service,
    this.onOpenSession,
  });

  final String namespaceId;
  final AuthConfig config;
  final TokenUsageDashboardService service;
  final ValueChanged<String>? onOpenSession;

  @override
  State<TokenUsageDashboardScreen> createState() =>
      _TokenUsageDashboardScreenState();
}

class _TokenUsageDashboardScreenState extends State<TokenUsageDashboardScreen> {
  TokenUsagePeriod _period = TokenUsagePeriod.today;
  TokenUsageDashboardModel? _data;
  bool _loading = true;
  String? _error;
  bool _detailedTrend = false;
  int _rankingTab = 0;

  @override
  void initState() {
    super.initState();
    _data = widget.service.peek(widget.namespaceId, widget.config, _period);
    _loading = _data == null;
    _load();
  }

  Future<void> _load({bool forceRefresh = false}) async {
    if (mounted) setState(() => _error = null);
    try {
      final data = await widget.service.load(
        widget.namespaceId,
        widget.config,
        _period,
        forceRefresh: forceRefresh,
      );
      if (!mounted || data.period != _period) return;
      setState(() {
        _data = data;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  void _changePeriod(TokenUsagePeriod value) {
    if (_period == value) return;
    setState(() {
      _period = value;
      _data = widget.service.peek(widget.namespaceId, widget.config, value);
      _loading = _data == null;
      _error = null;
    });
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      backgroundColor: tokens.pageBackground,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('Token 用量')),
        actions: [
          IconButton(
            tooltip: context.tr('刷新'),
            onPressed: _loading ? null : () => _load(forceRefresh: true),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: SettingsPageBody(
        onRefresh: () => _load(forceRefresh: true),
        bottomPadding: 32,
        children: [
          SettingsSegmentedControl<TokenUsagePeriod>(
            segments: [
              ButtonSegment(
                value: TokenUsagePeriod.today,
                label: Text(context.tr('今日')),
              ),
              ButtonSegment(
                value: TokenUsagePeriod.sevenDays,
                label: Text(context.tr('近 7 天')),
              ),
              ButtonSegment(
                value: TokenUsagePeriod.all,
                label: Text(context.tr('全部')),
              ),
            ],
            selected: {_period},
            onSelectionChanged: (value) => _changePeriod(value.first),
          ),
          const SizedBox(height: 12),
          if (_loading && _data == null)
            const SizedBox(
              height: 280,
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_data == null)
            _ErrorState(
              message: _error,
              onRetry: () => _load(forceRefresh: true),
            )
          else ...[
            TokenUsageSummaryCard(data: _data!, period: _period),
            if (_error != null) ...[
              const SizedBox(height: 12),
              _InlineError(
                message: _error!,
                onRetry: () => _load(forceRefresh: true),
              ),
            ],
            const SettingsSectionGap(),
            TokenUsageSection(
              title: context.tr('消耗趋势'),
              detail: _trendRangeLabel(_data!),
              children: [
                SettingsSegmentedControl<bool>(
                  segments: [
                    ButtonSegment(
                      value: false,
                      label: Text(context.tr('总 Token')),
                    ),
                    ButtonSegment(
                      value: true,
                      label: Text(context.tr('输入 / 输出')),
                    ),
                  ],
                  selected: {_detailedTrend},
                  onSelectionChanged: (value) =>
                      setState(() => _detailedTrend = value.first),
                ),
                const SizedBox(height: 20),
                TokenUsageTrendChart(
                  points: _data!.trend,
                  detailed: _detailedTrend,
                ),
              ],
            ),
            const SettingsSectionGap(),
            TokenUsageSection(
              title: context.tr('Token 构成'),
              children: [
                if (_data!.breakdownAvailable)
                  TokenUsageBreakdownChart(data: _data!.breakdown)
                else
                  Text(
                    context.tr('升级前的历史数据仅保留总量，新的消耗会逐步补全构成。'),
                    style: Theme.of(
                      context,
                    ).textTheme.bodyMedium?.copyWith(color: tokens.textMuted),
                  ),
              ],
            ),
            const SettingsSectionGap(),
            TokenUsageSection(
              title: context.tr('消耗排行'),
              children: [
                SettingsSegmentedControl<int>(
                  segments: [
                    ButtonSegment(value: 0, label: Text(context.tr('会话'))),
                    ButtonSegment(value: 1, label: Text(context.tr('工作区'))),
                    ButtonSegment(value: 2, label: Text(context.tr('模型'))),
                  ],
                  selected: {_rankingTab},
                  onSelectionChanged: (value) =>
                      setState(() => _rankingTab = value.first),
                ),
                const SizedBox(height: 16),
                TokenUsageRankingList(
                  rankings: _rankingTab == 0
                      ? _data!.sessionRankings
                      : _rankingTab == 1
                      ? _data!.workspaceRankings
                      : _data!.modelRankings,
                  onOpenSession: widget.onOpenSession,
                ),
              ],
            ),
            const SettingsSectionGap(),
            TokenUsageSection(
              title: context.tr('效率观察'),
              children: [
                TokenUsageEfficiencySummary(
                  metrics: _data!.metrics,
                  cachedTokens: _data!.breakdown.cachedInputTokens,
                ),
              ],
            ),
            if (_data!.generatedAt != null) ...[
              const SizedBox(height: 16),
              Text(
                AppText.tokenUsageUpdatedAt(
                  _formatUpdatedAt(_data!.generatedAt!),
                ),
                textAlign: TextAlign.center,
                style: Theme.of(
                  context,
                ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

class _InlineError extends StatelessWidget {
  const _InlineError({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: Text(message, maxLines: 2, overflow: TextOverflow.ellipsis),
        ),
        IconButton(
          tooltip: context.tr('重试'),
          onPressed: onRetry,
          icon: const Icon(Icons.refresh_rounded),
        ),
      ],
    );
  }
}

class _ErrorState extends StatelessWidget {
  const _ErrorState({required this.message, required this.onRetry});
  final String? message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 72),
      child: Column(
        children: [
          const Icon(Icons.data_usage_rounded, size: 40),
          const SizedBox(height: 12),
          Text(
            message ?? context.tr('暂时无法加载 Token 用量'),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 12),
          FilledButton.icon(
            onPressed: onRetry,
            icon: const Icon(Icons.refresh_rounded),
            label: Text(context.tr('重试')),
          ),
        ],
      ),
    );
  }
}

String _trendRangeLabel(TokenUsageDashboardModel data) {
  if (data.trend.isEmpty) return '';
  return '${data.trend.first.label} - ${data.trend.last.label}';
}

String _formatUpdatedAt(DateTime value) {
  final local = value.toLocal();
  return '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
}
