import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/diagnostics_info.dart';
import '../models/gateway_namespace.dart';
import '../models/gateway_update_status.dart';
import '../services/gateway_api.dart';
import '../services/gateway_api_exception.dart';
import 'settings_ui.dart';

/// 版本页只读取当前空间的快照；安装进度轮询由独立更新页负责。
class GatewayVersionSection extends StatefulWidget {
  const GatewayVersionSection({
    super.key,
    required this.namespace,
    required this.api,
    required this.onOpenUpdate,
    this.enabled = true,
  });

  final GatewayNamespace namespace;
  final GatewayApi api;
  final VoidCallback onOpenUpdate;
  final bool enabled;

  @override
  State<GatewayVersionSection> createState() => GatewayVersionSectionState();
}

class GatewayVersionSectionState extends State<GatewayVersionSection>
    with AutomaticKeepAliveClientMixin {
  GatewayUpdateStatus? _status;
  GatewayUpdateInfoModel? _update;
  String? _error;
  bool _checking = false;

  // 长页面滚动离开可视区时保留检查结果，避免反复创建状态和发请求。
  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    refresh();
  }

  Future<void> refresh() async {
    if (_checking) return;
    setState(() {
      _checking = true;
      _error = null;
      _update = null;
    });
    try {
      final status = await widget.api.fetchGatewayUpdateStatus(
        widget.namespace.config,
      );
      if (!mounted) return;
      setState(() => _status = status);
      // 已有安装任务优先展示继续入口，不依赖版本源恢复后才能重启。
      if (!_hasPendingUpdate) {
        final update = await widget.api.fetchGatewayUpdateInfo(
          widget.namespace.config,
        );
        if (!mounted) return;
        if (update.latestVersion.trim().isEmpty ||
            update.errorMessage.isNotEmpty) {
          throw const FormatException('Gateway version unavailable');
        }
        setState(() => _update = update);
      }
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error is GatewayApiException
            ? error.message
            : context.tr('无法获取可用更新，请稍后重新检查。');
      });
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  bool get _hasPendingUpdate =>
      _status?.installing == true ||
      _status?.canRestart == true ||
      _status?.phase == 'restarting' ||
      (_status?.phase == 'failed' && _status!.targetVersion.isNotEmpty);

  String get _statusLabel {
    if (_checking) return '正在检查更新';
    if (_error != null) return '请重新检查更新状态';
    if (_status?.canRestart == true) return '安装完成，等待重启';
    if (_status?.phase == 'restarting') return '正在重连 Gateway';
    if (_status?.installing == true) {
      return _status?.effectiveStage == 'verifying' ? '正在校验安装' : '正在下载并安装';
    }
    if (_hasPendingUpdate) return '更新未完成';
    return _update?.hasUpdate == true ? '发现新版本' : '已是最新版本';
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final canOpen =
        !_checking &&
        _error == null &&
        (_hasPendingUpdate || _update?.hasUpdate == true);
    final targetVersion = _hasPendingUpdate
        ? _status!.targetVersion
        : _update?.hasUpdate == true
        ? _update!.latestVersion
        : '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SettingsSectionLabel('Gateway'),
        SettingsPanel(
          children: [
            SettingsActionRow(
              icon: Icons.dns_outlined,
              title: widget.namespace.name,
              subtitle: widget.namespace.config.baseUrl,
              showChevron: false,
              onTap: null,
            ),
            if (_status != null)
              SettingsInfoRow(
                icon: Icons.info_outline_rounded,
                title: context.tr('当前运行版本'),
                value: _status!.currentVersion,
              ),
            if (!_checking && _error == null && targetVersion.isNotEmpty)
              SettingsInfoRow(
                icon: Icons.new_releases_outlined,
                title: context.tr('目标版本'),
                value: targetVersion,
              ),
            SettingsActionRow(
              key: const ValueKey('gateway-version-status'),
              icon: _error == null
                  ? Icons.system_update_alt_rounded
                  : Icons.error_outline_rounded,
              title: context.tr(_statusLabel),
              subtitle: _error == null ? null : context.tr(_error!),
              loading: _checking,
              showChevron: false,
              onTap: null,
            ),
            if (canOpen)
              SettingsActionRow(
                icon: Icons.system_update_alt_rounded,
                title: context.tr(_hasPendingUpdate ? '查看更新状态' : '更新 Gateway'),
                subtitle: _status?.supported == false
                    ? context.tr('请在部署设备上更新')
                    : null,
                enabled: widget.enabled,
                onTap: widget.onOpenUpdate,
              ),
            if (_error != null)
              SettingsActionRow(
                icon: Icons.refresh_rounded,
                title: context.tr('重新检查'),
                enabled: widget.enabled && !_checking,
                onTap: refresh,
              ),
          ],
        ),
      ],
    );
  }
}
