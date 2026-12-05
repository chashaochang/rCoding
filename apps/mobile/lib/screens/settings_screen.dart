import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_namespace.dart';
import '../services/agent_provider_repository.dart';
import '../services/gateway_connection_path_tracker.dart';
import '../services/gateway_namespace_repository.dart';
import '../services/local_storage_service.dart';
import '../services/schedule_repository.dart';
import '../services/harmony_install_service.dart';
import '../widgets/gateway_connection_sheet.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/gateway_connection_path_status.dart';
import '../widgets/settings_ui.dart';
import 'agent_provider_list_screen.dart';
import 'approval_rules_screen.dart';
import 'board_pairing_screen.dart';
import 'cache_management_screen.dart';
import 'codex_extensions_screen.dart';
import 'diagnostics_screen.dart';
import 'experience_preferences_screen.dart';
import 'gateway_connection_screen.dart';
import 'provider_quota_summary_screen.dart';
import 'gateway_console_screen.dart';
import 'version_upgrade_screen.dart';
import 'schedules_screen.dart';
import 'harmony_install_screen.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({
    super.key,
    required this.namespace,
    required this.namespaceRepository,
    required this.storageService,
    required this.onNamespaceChanged,
    required this.serviceStatusLabel,
    required this.lastRefreshAt,
    this.workspacePath = '',
  });

  final GatewayNamespace namespace;
  final GatewayNamespaceRepository namespaceRepository;
  final LocalStorageService storageService;
  final ValueChanged<GatewayNamespace?> onNamespaceChanged;
  final String serviceStatusLabel;
  final DateTime? lastRefreshAt;
  final String workspacePath;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final GatewayConnectionPathTracker _connectionPathTracker =
      GatewayConnectionPathTracker.instance;
  late GatewayNamespace _namespace;
  GatewayConnectionPathSnapshot _connectionPath =
      const GatewayConnectionPathSnapshot.unknown();
  bool _removingNamespace = false;

  AuthConfig get _config => _namespace.config;

  @override
  void initState() {
    super.initState();
    _namespace = widget.namespace;
    _connectionPath = _matchingConnectionPath();
    _connectionPathTracker.addListener(_handleConnectionPathChanged);
  }

  @override
  void dispose() {
    _connectionPathTracker.removeListener(_handleConnectionPathChanged);
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant SettingsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.namespace.id != widget.namespace.id ||
        oldWidget.namespace != widget.namespace) {
      _namespace = widget.namespace;
      _connectionPath = _matchingConnectionPath();
    }
  }

  GatewayConnectionPathSnapshot _matchingConnectionPath() {
    return _connectionPathTracker.matches(_config)
        ? _connectionPathTracker.value
        : const GatewayConnectionPathSnapshot.unknown();
  }

  void _handleConnectionPathChanged() {
    final next = _matchingConnectionPath();
    if (identical(next, _connectionPath) || !mounted) {
      return;
    }
    setState(() {
      _connectionPath = next;
    });
  }

  void _handleNamespaceChanged(GatewayNamespace? namespace) {
    if (namespace != null) {
      setState(() {
        _namespace = namespace;
        _connectionPath = _matchingConnectionPath();
      });
    }
    widget.onNamespaceChanged(namespace);
  }

  Future<void> _push(Widget screen) {
    return Navigator.of(
      context,
    ).push<void>(MaterialPageRoute(builder: (context) => screen));
  }

  Future<void> _openGatewayConnection() {
    return _push(
      GatewayConnectionScreen(
        namespace: _namespace,
        namespaceRepository: widget.namespaceRepository,
        storageService: widget.storageService,
        onNamespaceChanged: _handleNamespaceChanged,
      ),
    );
  }

  Future<void> _openGatewayConsole() {
    return _push(GatewayConsoleScreen(config: _config));
  }

  Future<void> _openAgentProviders() {
    return _push(
      AgentProviderListScreen(
        namespaceId: _namespace.id,
        config: _config,
        repository: AgentProviderRepository.instance,
      ),
    );
  }

  Future<void> _openCodexExtensions() {
    return _push(
      CodexExtensionsScreen(
        config: _config,
        workspacePath: widget.workspacePath,
      ),
    );
  }

  Future<void> _openBoardPairing() {
    return _push(BoardPairingScreen(config: _config));
  }

  Future<void> _openDiagnostics() {
    return _push(
      DiagnosticsScreen(
        namespaceId: _namespace.id,
        config: _config,
        connectionLabel: _serviceStatusWithPath(),
        lastRefreshAt: widget.lastRefreshAt,
      ),
    );
  }

  Future<void> _openCacheManagement() {
    return _push(CacheManagementScreen(namespaceId: _namespace.id));
  }

  Future<void> _openVersionUpgrade() {
    return _push(VersionUpgradeScreen(namespace: _namespace));
  }

  Future<void> _openExperiencePreferences() {
    return _push(const ExperiencePreferencesScreen());
  }

  Future<void> _openApprovalRules() {
    return _push(ApprovalRulesScreen(config: _config));
  }

  Future<void> _confirmRemoveNamespace() async {
    if (_removingNamespace) {
      return;
    }

    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('移除当前空间'),
      message: context.tr('将清除这个空间保存在手机上的登录信息。'),
      confirmLabel: context.tr('移除'),
      destructive: true,
      icon: Icons.logout_rounded,
    );

    if (!confirmed || !mounted) {
      return;
    }

    setState(() {
      _removingNamespace = true;
    });
    final next = await widget.namespaceRepository.removeActive();
    widget.onNamespaceChanged(next);
    if (next != null && mounted) {
      setState(() {
        _namespace = next;
      });
    }
    if (mounted) {
      setState(() {
        _removingNamespace = false;
      });
    }
  }

  String _gatewayConnectionSummary() {
    final modeLabel = gatewayConnectionModeLabel(_config.connectionMode);
    final lanLabel = _config.hasLanBaseUrl
        ? AppText.current('已配置局域网')
        : AppText.current('未配置局域网');
    final pathLabel = _connectionPath.kind == GatewayConnectionPathKind.unknown
        ? null
        : gatewayConnectionPathLabel(_connectionPath.kind);
    return [_namespace.name, modeLabel, lanLabel, ?pathLabel].join(' · ');
  }

  String _serviceStatusWithPath() {
    if (_connectionPath.kind == GatewayConnectionPathKind.unknown ||
        widget.serviceStatusLabel == AppText.current('连接异常')) {
      return widget.serviceStatusLabel;
    }
    return '${widget.serviceStatusLabel} · '
        '${gatewayConnectionPathLabel(_connectionPath.kind)}';
  }

  String _lastRefreshLabel() {
    final lastRefreshAt = widget.lastRefreshAt;
    if (lastRefreshAt == null) {
      return context.tr('尚未成功刷新');
    }
    return _formatTimeLabel(lastRefreshAt.toIso8601String());
  }

  String _formatTimeLabel(String value) {
    final dateTime = DateTime.tryParse(value);
    if (dateTime == null) {
      return AppText.current('时间未知');
    }

    final local = dateTime.toLocal();
    return '${local.month.toString().padLeft(2, '0')}-'
        '${local.day.toString().padLeft(2, '0')} '
        '${local.hour.toString().padLeft(2, '0')}:'
        '${local.minute.toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('设置'))),
      body: SettingsPageBody(
        children: [
          SettingsSectionLabel(context.tr('当前工作台')),
          SettingsPanel(
            children: [
              SettingsInfoRow(
                icon: Icons.layers_outlined,
                title: context.tr('空间'),
                value: _namespace.name,
              ),
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.account_circle_outlined,
                title: context.tr('账号'),
                value: _config.username,
              ),
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.cloud_outlined,
                title: context.tr('网关'),
                value: _gatewayConnectionSummary(),
              ),
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.health_and_safety_outlined,
                title: context.tr('服务状态'),
                value:
                    '${_serviceStatusWithPath()} · ${context.tr('最近刷新')} ${_lastRefreshLabel()}',
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('配置')),
          SettingsPanel(
            children: [
              if (HarmonyInstallService.supported) ...[
                SettingsActionRow(
                  icon: Icons.install_mobile_rounded,
                  title: context.tr('鸿蒙应用安装'),
                  subtitle: context.tr('华为账号授权、签名与本机安装'),
                  onTap: () => unawaited(_push(const HarmonyInstallScreen())),
                ),
                const SettingsItemGap(),
              ],
              SettingsActionRow(
                icon: Icons.cloud_sync_outlined,
                title: context.tr('网关连接'),
                subtitle: _gatewayConnectionSummary(),
                onTap: () => unawaited(_openGatewayConnection()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.language_rounded,
                title: context.tr('Gateway Web 管理台'),
                subtitle: context.tr('在 App 内打开 Gateway 网页'),
                onTap: () => unawaited(_openGatewayConsole()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.hub_outlined,
                title: AppText.current('Agent Provider'),
                subtitle: AppText.current('管理会话使用的模型与运行时'),
                onTap: () => unawaited(_openAgentProviders()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                key: const ValueKey('settings-provider-quota-row'),
                icon: Icons.account_balance_wallet_outlined,
                title: context.tr('模型额度'),
                subtitle: context.tr('查看已启用 Provider 的实时可用额度'),
                onTap: () => unawaited(
                  _push(ProviderQuotaSummaryScreen(config: _config)),
                ),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.schedule_rounded,
                title: context.tr('定时任务'),
                subtitle: context.tr('管理任务与查看执行结果'),
                onTap: () => _push(
                  SchedulesScreen(
                    repository: ScheduleRepository(
                      config: _config,
                      namespaceId: _namespace.id,
                    ),
                  ),
                ),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.extension_outlined,
                title: context.tr('扩展'),
                subtitle: context.tr('查看并管理各运行时的扩展能力'),
                onTap: () => unawaited(_openCodexExtensions()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.qr_code_scanner_rounded,
                title: context.tr('桌面看板'),
                subtitle: context.tr('扫码绑定 ESP32 小屏'),
                onTap: () => unawaited(_openBoardPairing()),
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('状态与维护')),
          SettingsPanel(
            children: [
              SettingsActionRow(
                icon: Icons.medical_information_outlined,
                title: context.tr('服务诊断'),
                subtitle: _serviceStatusWithPath(),
                onTap: () => unawaited(_openDiagnostics()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.storage_rounded,
                title: context.tr('存储与缓存'),
                subtitle: context.tr('查看并清理本机生成图片缓存'),
                onTap: () => unawaited(_openCacheManagement()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.system_update_alt_rounded,
                title: context.trCompact('版本与升级'),
                subtitle: context.tr('查看 App / Gateway 版本'),
                onTap: () => unawaited(_openVersionUpgrade()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.tune_rounded,
                title: context.trCompact('体验偏好'),
                subtitle: context.tr('提示音、后台守候、原始事件'),
                onTap: () => unawaited(_openExperiencePreferences()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.verified_user_outlined,
                title: context.trCompact('授权规则'),
                subtitle: context.tr('管理本机自动确认范围'),
                onTap: () => unawaited(_openApprovalRules()),
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('会话')),
          SettingsPanel(
            children: [
              SettingsActionRow(
                icon: Icons.logout_rounded,
                title: context.tr('移除当前空间'),
                subtitle: _removingNamespace
                    ? context.tr('正在移除...')
                    : context.tr('清除当前空间在手机上的登录信息'),
                destructive: true,
                showChevron: false,
                loading: _removingNamespace,
                onTap: _removingNamespace
                    ? null
                    : () => unawaited(_confirmRemoveNamespace()),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
