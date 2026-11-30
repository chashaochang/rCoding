import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/codex_account_usage.dart';
import '../models/provider_usage.dart';
import '../services/gateway_api.dart';
import '../widgets/settings_ui.dart';
import '../widgets/settings_surface.dart';
import '../widgets/token_usage_drawer_summary.dart';

class CodexAccountUsageScreen extends StatefulWidget {
  const CodexAccountUsageScreen({
    super.key,
    required this.config,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;

  @override
  State<CodexAccountUsageScreen> createState() =>
      _CodexAccountUsageScreenState();
}

class _CodexAccountUsageScreenState extends State<CodexAccountUsageScreen> {
  CodexAccountUsageModel? _usage;
  ProviderUsageModel? _providerUsage;
  bool _loading = true;
  String? _accountError;
  String? _providerError;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load({bool refresh = false}) async {
    if (mounted) {
      setState(() {
        _loading = _usage == null && _providerUsage == null;
        _accountError = null;
        _providerError = null;
      });
    }
    final accountFuture = _capture(
      () => widget.gatewayApi.fetchCodexAccountUsage(
        widget.config,
        refresh: refresh,
      ),
    );
    final providerFuture = _capture(
      () =>
          widget.gatewayApi.fetchProviderUsage(widget.config, refresh: refresh),
    );
    final accountResult = await accountFuture;
    final providerResult = await providerFuture;
    if (!mounted) return;
    setState(() {
      if (accountResult.data != null) _usage = accountResult.data;
      if (providerResult.data != null) _providerUsage = providerResult.data;
      _accountError = accountResult.error;
      _providerError = providerResult.error;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('Codex 账号与 Provider 额度')),
        actions: [
          IconButton(
            tooltip: context.tr('刷新'),
            onPressed: _loading ? null : () => unawaited(_load(refresh: true)),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _loading && _usage == null && _providerUsage == null
          ? const SettingsLoadingState()
          : _usage == null && _providerUsage == null
          ? SettingsErrorState(
              title: context.tr('无法读取账号额度'),
              message: _combinedError,
              onRetry: () => unawaited(_load(refresh: true)),
            )
          : _buildContent(),
    );
  }

  String? get _combinedError {
    final messages = {_accountError, _providerError}.whereType<String>();
    return messages.isEmpty ? null : messages.join('\n');
  }

  Widget _buildContent() {
    final usage = _usage;
    final providerUsage = _providerUsage;
    final hasCodexUsage = usage?.supported == true;
    final hasProviderUsage = providerUsage?.supported == true;
    return SettingsPageBody(
      onRefresh: () => _load(refresh: true),
      children: [
        if (_combinedError != null) ...[
          SettingsNotice(
            message: _combinedError!,
            tone: SettingsNoticeTone.warning,
          ),
          const SettingsSectionGap(),
        ],
        if (hasProviderUsage) ...[
          SettingsSectionLabel(context.tr('Provider 可用额度')),
          _ProviderUsagePanel(usage: providerUsage!),
          if (hasCodexUsage) const SettingsSectionGap(),
        ],
        if (hasCodexUsage) ...[
          SettingsSectionLabel(context.tr('Codex 账号')),
          SettingsPanel(
            children: [
              SettingsInfoRow(
                icon: Icons.account_circle_outlined,
                title: context.tr('认证方式'),
                value: _accountTypeLabel(context, usage!.accountType),
              ),
              if (usage.planType != null) ...[
                const SettingsItemGap(),
                SettingsInfoRow(
                  icon: Icons.workspace_premium_outlined,
                  title: context.tr('套餐'),
                  value: _planLabel(usage.planType!),
                ),
              ],
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.schedule_rounded,
                title: context.tr('更新时间'),
                value: _formatDateTime(usage.fetchedAt),
              ),
            ],
          ),
          const SettingsSectionGap(),
        ],
        if (!hasCodexUsage && !hasProviderUsage)
          SettingsNotice(
            title: context.tr('当前认证方式不提供额度信息'),
            message: usage?.requiresOpenaiAuth == true
                ? context.tr('请在 Codex 中完成 ChatGPT 登录后再刷新。')
                : context.tr('当前 Provider 暂不支持额度查询。'),
            tone: SettingsNoticeTone.warning,
            icon: Icons.data_usage_outlined,
          )
        else if (hasCodexUsage) ...[
          SettingsSectionLabel(context.tr('额度窗口')),
          if (usage!.rateLimits.isEmpty)
            SettingsNotice(
              message: context.tr('当前账号没有返回可展示的额度窗口。'),
              icon: Icons.data_usage_outlined,
            )
          else
            ..._buildRateLimits(usage.rateLimits),
          if (usage.resetCreditsAvailable != null) ...[
            const SettingsSectionGap(),
            SettingsPanel(
              children: [
                SettingsInfoRow(
                  icon: Icons.restart_alt_rounded,
                  title: context.tr('额度重置次数'),
                  value: '${usage.resetCreditsAvailable}',
                ),
              ],
            ),
          ],
          if (!usage.summary.isEmpty) ...[
            const SettingsSectionGap(),
            SettingsSectionLabel(context.tr('使用摘要')),
            _UsageSummaryPanel(summary: usage.summary),
          ],
        ],
      ],
    );
  }

  List<Widget> _buildRateLimits(List<CodexRateLimitModel> rateLimits) {
    final widgets = <Widget>[];
    for (var index = 0; index < rateLimits.length; index += 1) {
      final limit = rateLimits[index];
      if (index > 0) widgets.add(const SettingsSectionGap());
      widgets.add(_RateLimitPanel(limit: limit, now: DateTime.now()));
    }
    return widgets;
  }
}

class _ProviderUsagePanel extends StatelessWidget {
  const _ProviderUsagePanel({required this.usage});

  final ProviderUsageModel usage;

  @override
  Widget build(BuildContext context) {
    final limit = usage.limit;
    final used = usage.used;
    final ratio = limit != null && limit > 0 && used != null
        ? (used / limit).clamp(0.0, 1.0)
        : null;
    final rows = <Widget>[
      SettingsInfoRow(
        icon: Icons.hub_outlined,
        title: context.tr('Provider'),
        value: usage.providerName ?? context.tr('当前 Provider'),
      ),
      SettingsInfoRow(
        icon: usage.unlimited
            ? Icons.all_inclusive_rounded
            : Icons.account_balance_wallet_outlined,
        title: context.tr('可用额度'),
        value: usage.unlimited
            ? context.tr('不限额')
            : _formatProviderAmount(usage, usage.limit),
      ),
      if (usage.used != null)
        SettingsInfoRow(
          icon: Icons.data_usage_rounded,
          title: context.tr('已用'),
          value: _formatProviderAmount(usage, usage.used),
        ),
      if (!usage.unlimited && usage.remaining != null)
        SettingsInfoRow(
          icon: Icons.savings_outlined,
          title: context.tr('剩余'),
          value: _formatProviderAmount(usage, usage.remaining),
        ),
      if (usage.expiresAt != null)
        SettingsInfoRow(
          icon: Icons.event_available_outlined,
          title: context.tr('到期时间'),
          value: _formatDateTime(usage.expiresAt!),
        ),
      SettingsInfoRow(
        icon: Icons.schedule_rounded,
        title: context.tr('更新时间'),
        value: _formatDateTime(usage.fetchedAt),
      ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SettingsPanel(
          children: [
            for (var index = 0; index < rows.length; index += 1) ...[
              if (index > 0) const SettingsItemGap(),
              rows[index],
            ],
          ],
        ),
        if (ratio != null) ...[
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: ratio,
              minHeight: 7,
              backgroundColor: Theme.of(
                context,
              ).colorScheme.surfaceContainerHighest,
            ),
          ),
        ],
      ],
    );
  }
}

class _RateLimitPanel extends StatelessWidget {
  const _RateLimitPanel({required this.limit, required this.now});

  final CodexRateLimitModel limit;
  final DateTime now;

  @override
  Widget build(BuildContext context) {
    final windows = <({String label, CodexRateLimitWindowModel value})>[
      if (limit.primary != null)
        (label: _windowLabel(context, limit.primary!), value: limit.primary!),
      if (limit.secondary != null)
        (
          label: _windowLabel(context, limit.secondary!),
          value: limit.secondary!,
        ),
    ];
    return SettingsSurface(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(2, 0, 2, 8),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    limit.name ?? limit.id,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                if (limit.planType != null)
                  Text(
                    _planLabel(limit.planType!),
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
              ],
            ),
          ),
          if (windows.isEmpty)
            SettingsNotice(message: context.tr('这个额度没有返回时间窗口。'))
          else
            for (var index = 0; index < windows.length; index += 1) ...[
              if (index > 0) const SizedBox(height: 12),
              _RateLimitWindowRow(
                label: windows[index].label,
                window: windows[index].value,
                now: now,
              ),
            ],
          if (limit.spendControlReached == true ||
              limit.reachedType != null) ...[
            const SizedBox(height: 10),
            SettingsNotice(
              message: limit.spendControlReached == true
                  ? context.tr('当前账号已触发消费限制。')
                  : context.tr('当前额度已到达限制。'),
              tone: SettingsNoticeTone.warning,
            ),
          ],
        ],
      ),
    );
  }
}

class _RateLimitWindowRow extends StatelessWidget {
  const _RateLimitWindowRow({
    required this.label,
    required this.window,
    required this.now,
  });

  final String label;
  final CodexRateLimitWindowModel window;
  final DateTime now;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final resetTime = window.resetTime;
    return Semantics(
      label: '$label ${window.usedPercent}%',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w700),
                ),
              ),
              Text(
                '${window.usedPercent}%',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: colors.onSurfaceVariant,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
          const SizedBox(height: 7),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: window.usedPercent / 100,
              minHeight: 7,
              backgroundColor: colors.surfaceContainerHighest,
            ),
          ),
          if (resetTime != null) ...[
            const SizedBox(height: 6),
            Text(
              '${context.tr('重置于')} ${_formatDateTime(resetTime)} · '
              '${_relativeTime(context, resetTime, now)}',
              style: Theme.of(
                context,
              ).textTheme.labelSmall?.copyWith(color: colors.onSurfaceVariant),
            ),
          ],
        ],
      ),
    );
  }
}

class _UsageSummaryPanel extends StatelessWidget {
  const _UsageSummaryPanel({required this.summary});

  final CodexAccountUsageSummaryModel summary;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[
      if (summary.lifetimeTokens != null)
        SettingsInfoRow(
          icon: Icons.all_inclusive_rounded,
          title: context.tr('累计 Token'),
          value: formatTokenCount(summary.lifetimeTokens!),
        ),
      if (summary.peakDailyTokens != null)
        SettingsInfoRow(
          icon: Icons.trending_up_rounded,
          title: context.tr('单日峰值'),
          value: formatTokenCount(summary.peakDailyTokens!),
        ),
      if (summary.longestRunningTurnSec != null)
        SettingsInfoRow(
          icon: Icons.timer_outlined,
          title: context.tr('最长任务'),
          value: AppText.thinkingDuration(
            Duration(seconds: summary.longestRunningTurnSec!),
          ),
        ),
      if (summary.currentStreakDays != null)
        SettingsInfoRow(
          icon: Icons.local_fire_department_outlined,
          title: context.tr('当前连续使用'),
          value: AppText.accountUsageDays(summary.currentStreakDays!),
        ),
      if (summary.longestStreakDays != null)
        SettingsInfoRow(
          icon: Icons.emoji_events_outlined,
          title: context.tr('最长连续使用'),
          value: AppText.accountUsageDays(summary.longestStreakDays!),
        ),
    ];
    return SettingsPanel(
      children: [
        for (var index = 0; index < rows.length; index += 1) ...[
          if (index > 0) const SettingsItemGap(),
          rows[index],
        ],
      ],
    );
  }
}

String _accountTypeLabel(BuildContext context, String? value) {
  return switch (value?.toLowerCase()) {
    'chatgpt' => 'ChatGPT',
    'apikey' || 'api_key' => 'API Key',
    null || '' => context.tr('未知'),
    final type => type,
  };
}

String _planLabel(String value) {
  if (value.isEmpty) return value;
  return '${value[0].toUpperCase()}${value.substring(1)}';
}

String _windowLabel(BuildContext context, CodexRateLimitWindowModel window) {
  final minutes = window.windowDurationMins;
  if (minutes == null || minutes <= 0) return context.tr('额度窗口');
  if (minutes % (7 * 24 * 60) == 0) {
    final weeks = minutes ~/ (7 * 24 * 60);
    return AppText.accountQuotaWindowWeeks(weeks);
  }
  if (minutes % (24 * 60) == 0) {
    return AppText.accountQuotaWindowDays(minutes ~/ (24 * 60));
  }
  if (minutes % 60 == 0) {
    return AppText.accountQuotaWindowHours(minutes ~/ 60);
  }
  return AppText.accountQuotaWindowMinutes(minutes);
}

String _formatDateTime(DateTime value) {
  final local = value.toLocal();
  return '${local.month.toString().padLeft(2, '0')}-'
      '${local.day.toString().padLeft(2, '0')} '
      '${local.hour.toString().padLeft(2, '0')}:'
      '${local.minute.toString().padLeft(2, '0')}';
}

String _formatProviderAmount(ProviderUsageModel usage, double? value) {
  if (value == null) return '--';
  if (usage.unit == ProviderUsageUnit.tokens) {
    return '${formatTokenCount(value.round())} Token';
  }
  final symbol = switch (usage.unit) {
    ProviderUsageUnit.usd => r'$',
    ProviderUsageUnit.cny => '¥',
    ProviderUsageUnit.custom => usage.unitSymbol ?? '',
    ProviderUsageUnit.tokens || null => usage.unitSymbol ?? '',
  };
  final decimals = value.abs() >= 1000
      ? 2
      : value.abs() >= 1
      ? 2
      : 4;
  final parts = value.toStringAsFixed(decimals).split('.');
  final whole = parts.first;
  final sign = whole.startsWith('-') ? '-' : '';
  final digits = sign.isEmpty ? whole : whole.substring(1);
  final groups = <String>[];
  for (var end = digits.length; end > 0; end -= 3) {
    groups.add(digits.substring((end - 3).clamp(0, end), end));
  }
  final formatted = '$sign${groups.reversed.join(',')}.${parts.last}';
  return symbol.isEmpty ? formatted : '$symbol$formatted';
}

Future<_LoadResult<T>> _capture<T>(Future<T> Function() action) async {
  try {
    return _LoadResult(data: await action());
  } catch (error) {
    return _LoadResult(error: error.toString().replaceFirst('Exception: ', ''));
  }
}

class _LoadResult<T> {
  const _LoadResult({this.data, this.error});

  final T? data;
  final String? error;
}

String _relativeTime(BuildContext context, DateTime target, DateTime now) {
  final difference = target.difference(now);
  if (difference.isNegative) return context.tr('已到重置时间');
  if (difference.inDays > 0) {
    return AppText.accountResetInDays(difference.inDays);
  }
  if (difference.inHours > 0) {
    return AppText.accountResetInHours(difference.inHours);
  }
  final minutes = difference.inMinutes.clamp(1, 59);
  return AppText.accountResetInMinutes(minutes);
}
