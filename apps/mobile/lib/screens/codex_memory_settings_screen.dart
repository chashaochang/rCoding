import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/codex_memory_settings.dart';
import '../services/gateway_api.dart';
import '../widgets/settings_ui.dart';

class CodexMemorySettingsScreen extends StatefulWidget {
  const CodexMemorySettingsScreen({
    super.key,
    required this.config,
    this.providerId,
    this.providerName,
    this.gatewayApi = const GatewayApi(),
  });

  final String? providerId;
  final String? providerName;
  final AuthConfig config;
  final GatewayApi gatewayApi;

  @override
  State<CodexMemorySettingsScreen> createState() =>
      _CodexMemorySettingsScreenState();
}

class _CodexMemorySettingsScreenState extends State<CodexMemorySettingsScreen> {
  GatewayApi get _api => widget.gatewayApi.forProvider(widget.providerId);
  CodexMemorySettingsModel? _settings;
  bool _loading = true;
  bool _saving = false;
  bool _resetting = false;
  String? _message;
  bool _messageIsError = false;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final settings = await _api.fetchCodexMemorySettings(widget.config);
      if (!mounted) return;
      setState(() {
        _settings = settings;
        _loading = false;
        _message = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _messageIsError = true;
        _message = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _save(CodexMemorySettingsModel next) async {
    if (_saving || !next.supported) return;
    final previous = _settings;
    setState(() {
      _settings = next;
      _saving = true;
      _message = null;
    });
    try {
      final saved = await _api.saveCodexMemorySettings(widget.config, next);
      if (!mounted) return;
      setState(() {
        _settings = saved;
        _messageIsError = false;
        _message = AppText.current('记忆设置已保存。');
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _settings = previous;
        _messageIsError = true;
        _message = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _confirmReset() async {
    if (_resetting) return;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('清空会话记忆'),
      message: context.tr('这会删除此 Provider 的全部记忆，不会删除会话记录。'),
      confirmLabel: context.tr('清空'),
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );
    if (!confirmed || !mounted) return;

    setState(() {
      _resetting = true;
      _message = null;
    });
    try {
      await _api.resetCodexMemory(widget.config);
      if (!mounted) return;
      setState(() {
        _messageIsError = false;
        _message = AppText.current('会话记忆已清空。');
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _messageIsError = true;
        _message = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) setState(() => _resetting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final settings = _settings;
    final busy = _saving || _resetting;
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(
          widget.providerName == null
              ? context.tr('记忆管理')
              : '${widget.providerName} · ${context.tr('记忆管理')}',
        ),
      ),
      body: _loading
          ? const SettingsLoadingState()
          : settings == null
          ? SettingsErrorState(
              title: context.tr('加载记忆设置失败'),
              message: _message,
              onRetry: () => unawaited(_load()),
            )
          : SettingsPageBody(
              children: [
                if (!settings.supported)
                  SettingsNotice(
                    icon: Icons.info_outline_rounded,
                    message: context.tr('当前 Gateway 不支持记忆管理，请先升级 Gateway。'),
                  )
                else ...[
                  SettingsSectionLabel(context.tr('配置')),
                  SettingsPanel(
                    children: [
                      SettingsSwitchRow(
                        key: const ValueKey('memory-enabled-switch'),
                        icon: Icons.psychology_alt_outlined,
                        title: context.tr('启用会话记忆'),
                        subtitle: context.tr('此 Provider 的新会话默认使用并生成记忆'),
                        value: settings.enabled,
                        onChanged: busy
                            ? null
                            : (value) => unawaited(
                                _save(settings.copyWith(enabled: value)),
                              ),
                      ),
                      const SettingsItemGap(),
                      SettingsSwitchRow(
                        key: const ValueKey('memory-use-switch'),
                        icon: Icons.history_rounded,
                        title: context.tr('使用已有记忆'),
                        subtitle: context.tr('在新会话中引用之前整理的相关信息'),
                        value: settings.useMemories,
                        enabled: settings.enabled && !busy,
                        onChanged: !settings.enabled || busy
                            ? null
                            : (value) => unawaited(
                                _save(settings.copyWith(useMemories: value)),
                              ),
                      ),
                      const SettingsItemGap(),
                      SettingsSwitchRow(
                        key: const ValueKey('memory-generate-switch'),
                        icon: Icons.auto_awesome_outlined,
                        title: context.tr('从新会话生成记忆'),
                        subtitle: context.tr('Codex 在后台自动整理符合条件的会话'),
                        value: settings.generateMemories,
                        enabled: settings.enabled && !busy,
                        onChanged: !settings.enabled || busy
                            ? null
                            : (value) => unawaited(
                                _save(
                                  settings.copyWith(generateMemories: value),
                                ),
                              ),
                      ),
                      const SettingsItemGap(),
                      SettingsSwitchRow(
                        key: const ValueKey('memory-external-context-switch'),
                        icon: Icons.link_off_rounded,
                        title: context.tr('排除使用外部上下文的会话'),
                        subtitle: context.tr('使用 MCP 或网页搜索的会话不参与记忆生成'),
                        value: settings.disableOnExternalContext,
                        enabled: settings.enabled && !busy,
                        onChanged: !settings.enabled || busy
                            ? null
                            : (value) => unawaited(
                                _save(
                                  settings.copyWith(
                                    disableOnExternalContext: value,
                                  ),
                                ),
                              ),
                      ),
                    ],
                  ),
                  const SettingsSectionGap(),
                  SettingsNotice(
                    icon: Icons.dns_outlined,
                    message: context.tr('记忆仅用于此 Provider，不会同步到其他配置。'),
                  ),
                  const SettingsSectionGap(),
                  SettingsSectionLabel(context.tr('状态与维护')),
                  SettingsActionRow(
                    key: const ValueKey('memory-reset-button'),
                    icon: Icons.delete_outline_rounded,
                    title: context.tr('清空会话记忆'),
                    subtitle: context.tr('这会删除此 Provider 的全部记忆，不会删除会话记录。'),
                    destructive: true,
                    showChevron: false,
                    enabled: !busy,
                    loading: _resetting,
                    onTap: () => unawaited(_confirmReset()),
                  ),
                ],
                if (_message != null) ...[
                  const SizedBox(height: 14),
                  SettingsNotice(
                    message: _message!,
                    tone: _messageIsError
                        ? SettingsNoticeTone.danger
                        : SettingsNoticeTone.success,
                  ),
                ],
              ],
            ),
    );
  }
}
