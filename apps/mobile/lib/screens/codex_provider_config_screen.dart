import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/claude_code_config.dart';
import '../models/codex_provider_config.dart';
import '../services/gateway_api.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/settings_ui.dart';

enum _ProviderPanel { codex, claudeCode }

class CodexProviderConfigScreen extends StatefulWidget {
  const CodexProviderConfigScreen({
    super.key,
    required this.config,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;

  @override
  State<CodexProviderConfigScreen> createState() =>
      _CodexProviderConfigScreenState();
}

class _CodexProviderConfigScreenState extends State<CodexProviderConfigScreen> {
  static const List<String> _claudePermissionModes = [
    'default',
    'acceptEdits',
    'bypassPermissions',
    'plan',
    'dontAsk',
    'auto',
  ];

  final TextEditingController _providerNameController = TextEditingController(
    text: 'rcoding_app',
  );
  final TextEditingController _displayNameController = TextEditingController(
    text: 'rCoding App Provider',
  );
  final TextEditingController _baseUrlController = TextEditingController();
  final TextEditingController _apiKeyController = TextEditingController();
  final TextEditingController _modelsController = TextEditingController();

  final TextEditingController _claudeCommandController = TextEditingController(
    text: 'claude',
  );
  final TextEditingController _claudeHomeController = TextEditingController();
  final TextEditingController _claudeBaseUrlController =
      TextEditingController();
  final TextEditingController _claudeApiKeyController = TextEditingController();
  final TextEditingController _claudeDefaultModelController =
      TextEditingController();
  final TextEditingController _claudeModelsController = TextEditingController();

  _ProviderPanel _selectedPanel = _ProviderPanel.codex;

  bool _codexLoading = true;
  bool _codexTesting = false;
  bool _codexSaving = false;
  bool _codexHasSavedApiKey = false;
  String? _codexMessage;
  bool _codexMessageIsError = false;

  bool _claudeLoading = true;
  bool _claudeTesting = false;
  bool _claudeSaving = false;
  bool _claudeEnabled = false;
  bool _claudeHasSavedApiKey = false;
  bool _claudeAutoApprove = false;
  String _claudePermissionMode = 'default';
  String? _claudeMessage;
  bool _claudeMessageIsError = false;

  @override
  void initState() {
    super.initState();
    unawaited(_loadConfigs());
  }

  @override
  void dispose() {
    _providerNameController.dispose();
    _displayNameController.dispose();
    _baseUrlController.dispose();
    _apiKeyController.dispose();
    _modelsController.dispose();
    _claudeCommandController.dispose();
    _claudeHomeController.dispose();
    _claudeBaseUrlController.dispose();
    _claudeApiKeyController.dispose();
    _claudeDefaultModelController.dispose();
    _claudeModelsController.dispose();
    super.dispose();
  }

  Future<void> _loadConfigs() async {
    setState(() {
      _codexLoading = true;
      _claudeLoading = true;
      _codexMessage = null;
      _claudeMessage = null;
    });

    await Future.wait([_loadCodexConfig(), _loadClaudeConfig()]);
  }

  Future<void> _loadCodexConfig() async {
    try {
      final config = await widget.gatewayApi.fetchCodexProviderConfig(
        widget.config,
      );
      if (!mounted) {
        return;
      }
      if (config != null) {
        _providerNameController.text = config.providerName;
        _displayNameController.text = config.displayName;
        _baseUrlController.text = config.baseUrl;
        _modelsController.text = config.models.join('\n');
        _codexHasSavedApiKey = config.hasApiKey;
      }
      setState(() => _codexLoading = false);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _codexLoading = false;
        _codexMessageIsError = true;
        _codexMessage = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _loadClaudeConfig() async {
    try {
      final config = await widget.gatewayApi.fetchClaudeCodeConfig(
        widget.config,
      );
      if (!mounted) {
        return;
      }
      if (config != null) {
        _claudeEnabled = config.enabled;
        _claudeCommandController.text = config.command;
        _claudeHomeController.text = config.homePath;
        _claudeBaseUrlController.text = config.baseUrl;
        _claudeDefaultModelController.text = config.defaultModel;
        _claudeModelsController.text = config.models.join('\n');
        _claudeHasSavedApiKey = config.hasApiKey;
        _claudePermissionMode = _safeClaudePermissionMode(
          config.permissionMode,
        );
        _claudeAutoApprove = config.autoApprove;
      }
      setState(() => _claudeLoading = false);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _claudeLoading = false;
        _claudeMessageIsError = true;
        _claudeMessage = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  CodexProviderConfigDraft _codexDraft({String modelsSource = 'manual'}) {
    return CodexProviderConfigDraft(
      providerName: _providerNameController.text,
      displayName: _displayNameController.text,
      baseUrl: _baseUrlController.text,
      apiKey: _apiKeyController.text,
      clearApiKey: false,
      models: _splitModelList(_modelsController.text),
      modelsSource: modelsSource,
    );
  }

  ClaudeCodeConfigDraft _claudeDraft() {
    return ClaudeCodeConfigDraft(
      enabled: _claudeEnabled,
      command: _claudeCommandController.text,
      homePath: _claudeHomeController.text,
      baseUrl: _claudeBaseUrlController.text,
      apiKey: _claudeApiKeyController.text,
      clearApiKey: false,
      defaultModel: _claudeDefaultModelController.text,
      models: _splitModelList(_claudeModelsController.text),
      permissionMode: _claudePermissionMode,
      autoApprove: _claudeAutoApprove,
    );
  }

  Future<void> _testCodexConnection() async {
    setState(() {
      _codexTesting = true;
      _codexMessage = null;
    });

    try {
      final result = await widget.gatewayApi.testCodexProviderConfig(
        widget.config,
        _codexDraft(),
      );
      if (!mounted) {
        return;
      }
      if (result.ok && result.models.isNotEmpty) {
        _modelsController.text = result.models.join('\n');
        setState(() {
          _codexMessageIsError = false;
          _codexMessage = AppText.current('连接可用，已读取模型列表。');
        });
      } else {
        setState(() {
          _codexMessageIsError = true;
          _codexMessage = AppText.current('没有读取到模型列表，可以手动填写模型后保存。');
        });
      }
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _codexMessageIsError = true;
        _codexMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() => _codexTesting = false);
      }
    }
  }

  Future<void> _saveCodexConfig() async {
    setState(() {
      _codexSaving = true;
      _codexMessage = null;
    });

    try {
      final saved = await widget.gatewayApi.saveCodexProviderConfig(
        widget.config,
        _codexDraft(modelsSource: 'manual'),
      );
      if (!mounted) {
        return;
      }
      _apiKeyController.clear();
      setState(() {
        _codexHasSavedApiKey = saved.hasApiKey;
        _modelsController.text = saved.models.join('\n');
        _codexMessageIsError = false;
        _codexMessage = AppText.current('模型 API 配置已保存。');
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _codexMessageIsError = true;
        _codexMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() => _codexSaving = false);
      }
    }
  }

  Future<void> _testClaudeConnection() async {
    setState(() {
      _claudeTesting = true;
      _claudeMessage = null;
    });

    try {
      final result = await widget.gatewayApi.testClaudeCodeConfig(
        widget.config,
        _claudeDraft(),
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _claudeMessageIsError = !result.ok;
        _claudeMessage = result.ok
            ? AppText.current('Claude Code 可用。')
            : AppText.current('Claude Code 不可用，请检查配置。');
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _claudeMessageIsError = true;
        _claudeMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() => _claudeTesting = false);
      }
    }
  }

  Future<void> _saveClaudeConfig() async {
    setState(() {
      _claudeSaving = true;
      _claudeMessage = null;
    });

    try {
      final saved = await widget.gatewayApi.saveClaudeCodeConfig(
        widget.config,
        _claudeDraft(),
      );
      if (!mounted) {
        return;
      }
      _claudeApiKeyController.clear();
      setState(() {
        _claudeEnabled = saved.enabled;
        _claudeHasSavedApiKey = saved.hasApiKey;
        _claudeModelsController.text = saved.models.join('\n');
        _claudeDefaultModelController.text = saved.defaultModel;
        _claudePermissionMode = _safeClaudePermissionMode(saved.permissionMode);
        _claudeAutoApprove = saved.autoApprove;
        _claudeMessageIsError = false;
        _claudeMessage = AppText.current('Claude Code 配置已保存。');
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _claudeMessageIsError = true;
        _claudeMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() => _claudeSaving = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      backgroundColor: tokens.pageBackground,
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('模型 API')),
        actions: [
          IconButton(
            tooltip: AppText.current('刷新'),
            onPressed: (_codexLoading || _claudeLoading)
                ? null
                : () => unawaited(_loadConfigs()),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: SettingsPageBody(
        children: [
          _SettingsHeader(
            title: AppText.current('模型 API'),
            subtitle: AppText.current('配置 Codex 和 Claude Code'),
            icon: Icons.hub_outlined,
          ),
          const SizedBox(height: 14),
          _ProviderSwitcher(
            selectedPanel: _selectedPanel,
            onChanged: (panel) => setState(() => _selectedPanel = panel),
          ),
          const SizedBox(height: 14),
          AnimatedSwitcher(
            duration: const Duration(milliseconds: 180),
            child: _selectedPanel == _ProviderPanel.codex
                ? _buildCodexPanel(context)
                : _buildClaudePanel(context),
          ),
        ],
      ),
    );
  }

  Widget _buildCodexPanel(BuildContext context) {
    if (_codexLoading) {
      return const _LoadingPanel(key: ValueKey('codex-loading'));
    }

    return Column(
      key: const ValueKey('codex-panel'),
      children: [
        _SettingsSection(
          title: AppText.current('API 服务'),
          children: [
            _FormFieldBlock(
              label: AppText.current('Provider 名称'),
              child: TextField(
                key: const ValueKey('provider-name-field'),
                controller: _providerNameController,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(
                  context,
                  AppText.current('rcoding_app'),
                ),
              ),
            ),
            const _SettingsItemGap(),
            _FormFieldBlock(
              label: AppText.current('显示名称'),
              child: TextField(
                key: const ValueKey('display-name-field'),
                controller: _displayNameController,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(
                  context,
                  AppText.current('例如 GLM、OpenRouter'),
                ),
              ),
            ),
            const _SettingsItemGap(),
            _FormFieldBlock(
              label: AppText.current('Base URL'),
              child: TextField(
                key: const ValueKey('base-url-field'),
                controller: _baseUrlController,
                keyboardType: TextInputType.url,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(context, 'https://example.com/v1'),
              ),
            ),
            const _SettingsItemGap(),
            _FormFieldBlock(
              label: AppText.current('API Key'),
              helper: _codexHasSavedApiKey
                  ? AppText.current('已保存密钥，留空会继续使用。')
                  : null,
              child: TextField(
                key: const ValueKey('api-key-field'),
                controller: _apiKeyController,
                obscureText: true,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(
                  context,
                  AppText.current('输入新的 API Key'),
                ),
              ),
            ),
          ],
        ),
        _SettingsSection(
          title: AppText.current('模型'),
          children: [
            _FormFieldBlock(
              label: AppText.current('模型列表'),
              helper: AppText.current('每行一个模型。测试连接成功后会自动填充。'),
              child: TextField(
                key: const ValueKey('models-field'),
                controller: _modelsController,
                minLines: 5,
                maxLines: 8,
                decoration: _inputDecoration(context, 'glm-5.2'),
              ),
            ),
          ],
        ),
        _MessagePanel(message: _codexMessage, isError: _codexMessageIsError),
        _ActionButtons(
          testKey: const ValueKey('test-provider-button'),
          saveKey: const ValueKey('save-provider-button'),
          testing: _codexTesting,
          saving: _codexSaving,
          onTest: _testCodexConnection,
          onSave: _saveCodexConfig,
        ),
      ],
    );
  }

  Widget _buildClaudePanel(BuildContext context) {
    if (_claudeLoading) {
      return const _LoadingPanel(key: ValueKey('claude-loading'));
    }

    return Column(
      key: const ValueKey('claude-panel'),
      children: [
        _SettingsSection(
          title: AppText.current('API 服务'),
          children: [
            SwitchListTile.adaptive(
              key: const ValueKey('claude-enabled-switch'),
              value: _claudeEnabled,
              onChanged: (value) => setState(() => _claudeEnabled = value),
              title: Text(AppText.current('启用 Claude Code')),
              contentPadding: const EdgeInsets.fromLTRB(14, 4, 10, 4),
            ),
            const _SettingsItemGap(),
            _FormFieldBlock(
              label: AppText.current('Claude 命令'),
              child: TextField(
                key: const ValueKey('claude-command-field'),
                controller: _claudeCommandController,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(context, 'claude'),
              ),
            ),
            const _SettingsItemGap(),
            _FormFieldBlock(
              label: AppText.current('Claude Home'),
              child: TextField(
                key: const ValueKey('claude-home-field'),
                controller: _claudeHomeController,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(context, '~/.claude'),
              ),
            ),
            const _SettingsItemGap(),
            _FormFieldBlock(
              label: AppText.current('Base URL'),
              child: TextField(
                key: const ValueKey('claude-base-url-field'),
                controller: _claudeBaseUrlController,
                keyboardType: TextInputType.url,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(
                  context,
                  'https://api.anthropic.com',
                ),
              ),
            ),
            const _SettingsItemGap(),
            _FormFieldBlock(
              label: AppText.current('API Key'),
              helper: _claudeHasSavedApiKey
                  ? AppText.current('已保存密钥，留空会继续使用。')
                  : null,
              child: TextField(
                key: const ValueKey('claude-api-key-field'),
                controller: _claudeApiKeyController,
                obscureText: true,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(
                  context,
                  AppText.current('输入新的 API Key'),
                ),
              ),
            ),
          ],
        ),
        _SettingsSection(
          title: AppText.current('模型'),
          children: [
            _FormFieldBlock(
              label: AppText.current('默认模型'),
              child: TextField(
                key: const ValueKey('claude-default-model-field'),
                controller: _claudeDefaultModelController,
                textInputAction: TextInputAction.next,
                decoration: _inputDecoration(context, 'claude-sonnet-4-6'),
              ),
            ),
            const _SettingsItemGap(),
            _FormFieldBlock(
              label: AppText.current('模型列表'),
              helper: AppText.current('每行一个模型。'),
              child: TextField(
                key: const ValueKey('claude-models-field'),
                controller: _claudeModelsController,
                minLines: 4,
                maxLines: 8,
                decoration: _inputDecoration(context, 'claude-sonnet-4-6'),
              ),
            ),
          ],
        ),
        _SettingsSection(
          title: AppText.current('权限'),
          children: [
            _FormFieldBlock(
              label: AppText.current('权限模式'),
              child: DropdownButtonFormField<String>(
                key: const ValueKey('claude-permission-mode-field'),
                initialValue: _claudePermissionMode,
                isExpanded: true,
                decoration: _inputDecoration(context, AppText.current('默认')),
                items: _claudePermissionModes
                    .map(
                      (mode) => DropdownMenuItem<String>(
                        value: mode,
                        child: Text(_claudePermissionLabel(mode)),
                      ),
                    )
                    .toList(),
                onChanged: (value) {
                  if (value == null) {
                    return;
                  }
                  setState(() => _claudePermissionMode = value);
                },
              ),
            ),
            const _SettingsItemGap(),
            SwitchListTile.adaptive(
              key: const ValueKey('claude-auto-approve-switch'),
              value: _claudeAutoApprove,
              onChanged: (value) => setState(() => _claudeAutoApprove = value),
              title: Text(AppText.current('自动批准')),
              contentPadding: const EdgeInsets.fromLTRB(14, 4, 10, 4),
            ),
          ],
        ),
        _MessagePanel(message: _claudeMessage, isError: _claudeMessageIsError),
        _ActionButtons(
          testKey: const ValueKey('test-claude-button'),
          saveKey: const ValueKey('save-claude-button'),
          testing: _claudeTesting,
          saving: _claudeSaving,
          onTest: _testClaudeConnection,
          onSave: _saveClaudeConfig,
        ),
      ],
    );
  }

  InputDecoration _inputDecoration(BuildContext context, String hint) {
    return InputDecoration(hintText: hint);
  }

  static List<String> _splitModelList(String text) {
    return text
        .split(RegExp(r'\r?\n|,'))
        .map((item) => item.trim())
        .where((item) => item.isNotEmpty)
        .toList();
  }

  static String _safeClaudePermissionMode(String value) {
    return _claudePermissionModes.contains(value) ? value : 'default';
  }

  static String _claudePermissionLabel(String mode) {
    switch (mode) {
      case 'acceptEdits':
        return AppText.current('接受编辑');
      case 'bypassPermissions':
        return AppText.current('跳过确认');
      case 'plan':
        return AppText.current('计划');
      case 'dontAsk':
        return AppText.current('不询问');
      case 'auto':
        return AppText.current('自动');
      default:
        return AppText.current('默认');
    }
  }
}

class _ProviderSwitcher extends StatelessWidget {
  const _ProviderSwitcher({
    required this.selectedPanel,
    required this.onChanged,
  });

  final _ProviderPanel selectedPanel;
  final ValueChanged<_ProviderPanel> onChanged;

  @override
  Widget build(BuildContext context) {
    return _ResponsivePair(
      children: [
        _ProviderSwitchCard(
          key: const ValueKey('codex-panel-tab'),
          selected: selectedPanel == _ProviderPanel.codex,
          title: 'Codex',
          icon: Icons.terminal_rounded,
          onTap: () => onChanged(_ProviderPanel.codex),
        ),
        _ProviderSwitchCard(
          key: const ValueKey('claude-panel-tab'),
          selected: selectedPanel == _ProviderPanel.claudeCode,
          title: 'Claude Code',
          icon: Icons.auto_awesome_outlined,
          onTap: () => onChanged(_ProviderPanel.claudeCode),
        ),
      ],
    );
  }
}

class _ProviderSwitchCard extends StatelessWidget {
  const _ProviderSwitchCard({
    super.key,
    required this.selected,
    required this.title,
    required this.icon,
    required this.onTap,
  });

  final bool selected;
  final String title;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final color = selected ? tokens.primary : tokens.textSecondary;
    return Material(
      color: selected
          ? tokens.primarySoft.withValues(alpha: 0.58)
          : Colors.transparent,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 11, 12, 11),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 18, color: color),
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  title,
                  style: Theme.of(context).textTheme.labelLarge?.copyWith(
                    color: color,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 宽度与字号共同决定排列，避免连接和保存按钮被挤成多行碎字。
class _ResponsivePair extends StatelessWidget {
  const _ResponsivePair({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final scale = MediaQuery.textScalerOf(context).scale(1);
      final width = constraints.maxWidth < 320 * scale
          ? constraints.maxWidth
          : (constraints.maxWidth - 12) / 2;
      return Wrap(
        spacing: 12,
        runSpacing: 12,
        children: [
          for (final child in children) SizedBox(width: width, child: child),
        ],
      );
    },
  );
}

class _LoadingPanel extends StatelessWidget {
  const _LoadingPanel({super.key});

  @override
  Widget build(BuildContext context) {
    return const SizedBox(height: 180, child: SettingsLoadingState());
  }
}

class _ActionButtons extends StatelessWidget {
  const _ActionButtons({
    required this.testKey,
    required this.saveKey,
    required this.testing,
    required this.saving,
    required this.onTest,
    required this.onSave,
  });

  final Key testKey;
  final Key saveKey;
  final bool testing;
  final bool saving;
  final VoidCallback onTest;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    return _ResponsivePair(
      children: [
        OutlinedButton.icon(
          key: testKey,
          onPressed: testing || saving ? null : onTest,
          icon: testing
              ? const SizedBox.square(
                  dimension: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.cable_rounded),
          label: Text(AppText.current('测试连接')),
        ),
        FilledButton.icon(
          key: saveKey,
          onPressed: saving || testing ? null : onSave,
          icon: saving
              ? const SizedBox.square(
                  dimension: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.save_rounded),
          label: Text(AppText.current('保存')),
        ),
      ],
    );
  }
}

class _MessagePanel extends StatelessWidget {
  const _MessagePanel({required this.message, required this.isError});

  final String? message;
  final bool isError;

  @override
  Widget build(BuildContext context) {
    if (message == null) {
      return const SizedBox.shrink();
    }

    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SettingsNotice(
        message: message!,
        icon: isError
            ? Icons.error_outline_rounded
            : Icons.check_circle_outline_rounded,
        tone: isError ? SettingsNoticeTone.danger : SettingsNoticeTone.success,
      ),
    );
  }
}

class _SettingsHeader extends StatelessWidget {
  const _SettingsHeader({
    required this.title,
    required this.subtitle,
    required this.icon,
  });

  final String title;
  final String subtitle;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return SettingsNotice(title: title, message: subtitle, icon: icon);
  }
}

class _SettingsSection extends StatelessWidget {
  const _SettingsSection({required this.title, required this.children});

  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SettingsSectionLabel(title),
          SettingsPanel(children: children),
        ],
      ),
    );
  }
}

class _SettingsItemGap extends StatelessWidget {
  const _SettingsItemGap();

  @override
  Widget build(BuildContext context) {
    return const SettingsItemGap();
  }
}

class _FormFieldBlock extends StatelessWidget {
  const _FormFieldBlock({
    required this.label,
    required this.child,
    this.helper,
  });

  final String label;
  final String? helper;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return SettingsFormBlock(label: label, description: helper, child: child);
  }
}
