import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/diagnostics_info.dart';
import '../services/gateway_api.dart';
import '../services/gateway_connection_quality.dart';
import '../services/gateway_connection_path_tracker.dart';
import '../services/diagnostics_summary.dart';
import '../widgets/settings_ui.dart';
import '../widgets/diagnostics_runtime_panel.dart';
import '../widgets/diagnostics_connection_panel.dart';
import '../widgets/app_toast.dart';
import '../widgets/app_dialog.dart';
import 'cache_management_screen.dart';

class DiagnosticsScreen extends StatefulWidget {
  const DiagnosticsScreen({
    super.key,
    required this.config,
    required this.connectionLabel,
    required this.lastRefreshAt,
    this.gatewayApi = const GatewayApi(),
    this.namespaceId,
    this.connectionQuality,
  });

  final AuthConfig config;
  final String connectionLabel;
  final DateTime? lastRefreshAt;
  final GatewayApi gatewayApi;
  final String? namespaceId;
  final GatewayConnectionQuality? connectionQuality;

  @override
  State<DiagnosticsScreen> createState() => _DiagnosticsScreenState();
}

class _DiagnosticsScreenState extends State<DiagnosticsScreen> {
  bool _loading = true;
  bool _fetching = false;
  String? _errorMessage;
  DiagnosticsInfoModel? _diagnostics;
  String? _appVersion;
  GatewayConnectionQuality get _quality =>
      widget.connectionQuality ?? GatewayConnectionQuality.instance;

  @override
  void initState() {
    super.initState();
    _loadDiagnostics();
    _loadAppVersion();
  }

  Future<void> _loadAppVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (mounted) {
        setState(
          () => _appVersion =
              info.version +
              (info.buildNumber.isEmpty ? '' : '+${info.buildNumber}'),
        );
      }
    } catch (_) {
      // 平台未提供版本时保持未提供，不从 Gateway 版本猜 App 版本。
    }
  }

  Future<void> _previewSummary() async {
    final tracker = GatewayConnectionPathTracker.instance;
    final summary = buildDiagnosticsSummary(
      appVersion: _appVersion,
      diagnostics: _diagnostics,
      quality: _quality.snapshot(widget.config),
      pathKind: tracker.matches(widget.config)
          ? tracker.value.kind
          : GatewayConnectionPathKind.unknown,
    );
    final copy = await showDialog<bool>(
      context: context,
      builder: (context) => AppDialog(
        icon: Icons.description_outlined,
        title: Text(context.tr('诊断摘要（已脱敏）')),
        content: ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 420, maxWidth: 560),
          child: SingleChildScrollView(child: SelectableText(summary)),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(context.tr('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(context.tr('复制摘要')),
          ),
        ],
      ),
    );
    if (!mounted || copy != true) return;
    try {
      await Clipboard.setData(ClipboardData(text: summary));
      if (mounted) {
        AppToast.showSuccess(context, context.tr('诊断摘要已复制'));
      }
    } catch (_) {
      if (mounted) {
        AppToast.showError(context, context.tr('复制失败，请重试'));
      }
    }
  }

  Future<void> _loadDiagnostics() async {
    if (_fetching) return;
    _fetching = true;
    setState(() {
      _loading = true;
      _errorMessage = null;
    });

    try {
      final diagnostics = await widget.gatewayApi.fetchDiagnostics(
        widget.config,
      );

      if (!mounted) {
        return;
      }

      setState(() {
        _diagnostics = diagnostics;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }

      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      _fetching = false;
      if (mounted) {
        setState(() {
          _loading = false;
        });
      }
    }
  }

  String _formatTimeLabel(String value) {
    final dateTime = DateTime.tryParse(value);
    if (dateTime == null) {
      return AppText.current('时间未知');
    }

    final local = dateTime.toLocal();
    return '${local.year}-${local.month.toString().padLeft(2, '0')}-'
        '${local.day.toString().padLeft(2, '0')} '
        '${local.hour.toString().padLeft(2, '0')}:'
        '${local.minute.toString().padLeft(2, '0')}';
  }

  Widget _buildMetaCard(BuildContext context) {
    final diagnostics = _diagnostics;
    if (diagnostics == null) {
      return const SizedBox.shrink();
    }

    return Padding(
      padding: const EdgeInsets.all(2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SettingsSectionLabel(context.tr('连接诊断')),
          SettingsPanel(
            children: [
              _MetaLine(
                icon: Icons.dns_outlined,
                label: context.tr('网关名称'),
                value: diagnostics.gatewayName,
              ),
              _MetaLine(
                icon: Icons.info_outline_rounded,
                label: context.tr('网关版本'),
                value: diagnostics.gatewayVersion,
              ),
              _MetaLine(
                icon: Icons.link_rounded,
                label: context.tr('网关地址'),
                value: widget.config.baseUrl,
              ),
              _MetaLine(
                icon: Icons.account_circle_outlined,
                label: context.tr('当前账号'),
                value: widget.config.username,
              ),
              _MetaLine(
                icon: Icons.wifi_rounded,
                label: context.tr('连接状态'),
                value: widget.connectionLabel,
              ),
              _MetaLine(
                icon: Icons.forum_outlined,
                label: context.tr('会话状态'),
                value: AppText.diagnosticsSessionStatus(
                  total: diagnostics.sessionCount,
                  running: diagnostics.runningCount,
                  pendingApproval: diagnostics.pendingApprovalCount,
                ),
              ),
              _MetaLine(
                icon: Icons.lock_outline_rounded,
                label: context.tr('会话锁'),
                value: diagnostics.sessionRuntime.turnLock.lockedCount == 0
                    ? context.tr('无排他中的继续请求')
                    : AppText.exclusiveContinueRequests(
                        diagnostics.sessionRuntime.turnLock.lockedCount,
                      ),
              ),
              for (final provider in diagnostics.agentProviders.items)
                _MetaLine(
                  icon: Icons.smart_toy_outlined,
                  label: provider.displayName,
                  value: _providerStatusLabel(context, provider),
                ),
              _MetaLine(
                icon: Icons.refresh_rounded,
                label: context.tr('最近刷新'),
                value: widget.lastRefreshAt == null
                    ? context.tr('尚未成功刷新')
                    : _formatTimeLabel(widget.lastRefreshAt!.toIso8601String()),
              ),
              _MetaLine(
                icon: Icons.schedule_rounded,
                label: context.tr('诊断时间'),
                value: _formatTimeLabel(diagnostics.timestamp),
              ),
            ],
          ),
        ],
      ),
    );
  }

  String _providerStatusLabel(
    BuildContext context,
    AgentProviderDiagnosticModel provider,
  ) {
    if (!provider.enabled) {
      return context.tr('未启用');
    }
    final label = switch (provider.status) {
      'ready' => context.tr('配置完整'),
      'needs-config' => context.tr('需要配置'),
      'on-demand' => context.tr('首次使用时准备'),
      _ => context.tr('状态未知'),
    };
    final message = provider.message?.trim() ?? '';
    return message.isEmpty ? label : '$label · $message';
  }

  @override
  Widget build(BuildContext context) {
    final isInitialLoading =
        _loading && _diagnostics == null && _errorMessage == null;

    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('服务诊断')),
        actions: [
          IconButton(
            key: const ValueKey('diagnostics-copy-summary'),
            tooltip: context.tr('复制诊断摘要'),
            onPressed: _previewSummary,
            icon: const Icon(Icons.copy_all_outlined),
          ),
          IconButton(
            onPressed: _loading ? null : _loadDiagnostics,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: isInitialLoading
          ? SettingsLoadingState(label: context.tr('正在准备服务诊断'))
          : SettingsPageBody(
              onRefresh: _loadDiagnostics,
              children: [
                if (_errorMessage != null && _diagnostics == null)
                  SettingsErrorState(
                    title: context.tr('当前无法读取网关诊断信息'),
                    message: _errorMessage,
                    onRetry: _loading ? null : _loadDiagnostics,
                    icon: Icons.medical_information_outlined,
                  ),
                if (_errorMessage != null && _diagnostics != null)
                  SettingsNotice(
                    message: context.tr('刷新失败，当前显示上次读取的数据。'),
                    tone: SettingsNoticeTone.warning,
                  ),
                _buildMetaCard(context),
                DiagnosticsConnectionPanel(
                  config: widget.config,
                  quality: _quality,
                ),
                if (_diagnostics != null)
                  DiagnosticsRuntimePanel(
                    health: _diagnostics?.serverHealth,
                    clients: _diagnostics?.clients,
                    onOpenImageCache: widget.namespaceId == null
                        ? null
                        : () => Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (_) => CacheManagementScreen(
                                namespaceId: widget.namespaceId!,
                              ),
                            ),
                          ),
                  ),
              ],
            ),
    );
  }
}

class _MetaLine extends StatelessWidget {
  const _MetaLine({
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        SettingsInfoRow(icon: icon, title: label, value: value),
        const SettingsItemGap(),
      ],
    );
  }
}
