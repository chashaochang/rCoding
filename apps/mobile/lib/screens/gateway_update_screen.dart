import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../models/gateway_namespace.dart';
import '../services/gateway_api.dart';
import '../services/gateway_update_controller.dart';
import '../widgets/app_dialog.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';

class GatewayUpdateScreen extends StatefulWidget {
  const GatewayUpdateScreen({
    super.key,
    required this.namespace,
    this.api = const GatewayApi(),
  });
  final GatewayNamespace namespace;
  final GatewayApi api;

  @override
  State<GatewayUpdateScreen> createState() => _GatewayUpdateScreenState();
}

class _GatewayUpdateScreenState extends State<GatewayUpdateScreen>
    with WidgetsBindingObserver {
  late final GatewayUpdateController _controller;
  int _shownError = 0;
  bool _dialogOpen = false;
  bool _foreground = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _controller = GatewayUpdateController(
      config: widget.namespace.config,
      api: widget.api,
    );
    _controller.addListener(_changed);
    unawaited(_controller.refresh());
  }

  void _changed() {
    if (!mounted) return;
    setState(() {});
    if (_foreground &&
        !_dialogOpen &&
        _controller.errorMessage != null &&
        _controller.errorRevision > _shownError) {
      _dialogOpen = true;
      _shownError = _controller.errorRevision;
      final message = _controller.errorMessage!;
      WidgetsBinding.instance.addPostFrameCallback((_) async {
        if (!mounted) return;
        await showDialog<void>(
          context: context,
          builder: (dialogContext) => AppDialog(
            title: Text(context.tr('Gateway 更新')),
            icon: Icons.info_outline_rounded,
            content: SelectableText(context.tr(message)),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: Text(context.tr('关闭')),
              ),
            ],
          ),
        );
        _dialogOpen = false;
      });
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    _controller.setActive(_foreground);
  }

  Future<void> _restart() async {
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('重启并生效'),
      message: context.tr('重启会短暂断开连接，正在运行的任务可能中断。是否继续？'),
      confirmLabel: context.tr('重启并生效'),
      icon: Icons.restart_alt_rounded,
    );
    if (mounted && confirmed) await _controller.restart();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller.removeListener(_changed);
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final status = _controller.status;
    final stage = _controller.stage;
    final requiresManualUpdate =
        status?.supported == false &&
        _controller.errorMessage == null &&
        _controller.manifest?.hasUpdate == true;
    final label = switch (stage) {
      'checking' => '正在检查更新',
      'installing' => '正在下载并安装',
      'verifying' => '正在校验安装',
      'ready' => '安装完成，等待重启',
      'restarting' || 'reconnecting' => '正在重连 Gateway',
      'confirming' => '正在确认安装状态',
      'completed' => '新版本已生效',
      'failed' => '更新未完成',
      _ =>
        _controller.errorMessage != null
            ? '请重新检查更新状态'
            : requiresManualUpdate
            ? '请在部署设备上更新'
            : _controller.manifest?.hasUpdate == true
            ? '发现新版本'
            : _controller.manifest != null
            ? '已是最新版本'
            : '正在检查更新',
    };
    final stages = <String>['检查更新', '下载并安装', '校验安装', '等待重启'];
    final stageIndex = status?.canRestart == true
        ? 3
        : switch (stage) {
            'installing' || 'confirming' => 1,
            'verifying' => 2,
            'ready' || 'restarting' || 'reconnecting' || 'completed' => 3,
            _ => 0,
          };
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('更新 Gateway'))),
      body: SettingsPageBody(
        children: [
          Text(
            widget.namespace.name,
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: 6),
          SelectableText(
            widget.namespace.config.baseUrl,
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const SizedBox(height: 20),
          SettingsPanel(
            children: [
              Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      context.tr(label),
                      key: const ValueKey('gateway-update-stage'),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    if (status != null) ...[
                      const SizedBox(height: 12),
                      Text('${context.tr('当前运行版本')}：${status.currentVersion}'),
                    ],
                    if (_controller.targetVersion.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(
                        '${context.tr('目标版本')}：${_controller.targetVersion}',
                      ),
                    ],
                    if (_controller.busy ||
                        (_controller.working &&
                            _controller.errorMessage == null)) ...[
                      const SizedBox(height: 16),
                      const LinearProgressIndicator(),
                    ],
                    if (status?.installing == true ||
                        status?.canRestart == true) ...[
                      const SizedBox(height: 16),
                      for (var index = 0; index < stages.length; index++)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 5),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Icon(
                                index < stageIndex
                                    ? Icons.check_circle_outline_rounded
                                    : index == stageIndex
                                    ? Icons.radio_button_checked
                                    : Icons.radio_button_unchecked,
                                size: 18,
                                color: index <= stageIndex
                                    ? Theme.of(context).colorScheme.primary
                                    : Theme.of(context).disabledColor,
                              ),
                              const SizedBox(width: 8),
                              Expanded(child: Text(context.tr(stages[index]))),
                            ],
                          ),
                        ),
                    ],
                    if (requiresManualUpdate) ...[
                      const SizedBox(height: 12),
                      Text(context.tr('此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。')),
                    ],
                    if (status?.canRestart == true) ...[
                      const SizedBox(height: 12),
                      Text(context.tr('安装已完成，点击“重启并生效”后启用新版本。')),
                    ],
                    const SizedBox(height: 20),
                    Wrap(
                      spacing: 12,
                      runSpacing: 8,
                      children: [
                        if (_controller.canInstall)
                          FilledButton.icon(
                            onPressed: _controller.install,
                            icon: const Icon(Icons.system_update_alt_rounded),
                            label: Text(
                              context.tr(
                                status?.phase == 'failed' ? '重试安装' : '下载并安装',
                              ),
                            ),
                          ),
                        if (status?.canRestart == true)
                          FilledButton.icon(
                            onPressed: _controller.canRestart ? _restart : null,
                            icon: const Icon(Icons.restart_alt_rounded),
                            label: Text(context.tr('重启并生效')),
                          ),
                        OutlinedButton(
                          onPressed: _controller.busy
                              ? null
                              : () => _controller.refresh(),
                          child: Text(context.tr('重新检查')),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
