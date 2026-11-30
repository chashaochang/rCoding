import 'dart:async';
import 'dart:convert';

import 'codex_memory_settings_screen.dart';

import 'package:flutter/material.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';

import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../services/agent_provider_repository.dart';
import '../widgets/agent_provider_card.dart';
import '../widgets/official_codex_account_panel.dart';
import '../widgets/antigravity_account_panel.dart';
import '../widgets/provider_model_list_editor.dart';
import '../widgets/pi_model_settings.dart';
import '../widgets/pi_model_edit_dialog.dart';
import '../widgets/provider_model_capabilities_panel.dart';
import '../widgets/settings_ui.dart';

class AgentProviderEditScreen extends StatefulWidget {
  const AgentProviderEditScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.repository,
    required this.type,
    this.provider,
  });

  final String namespaceId;
  final AuthConfig config;
  final AgentProviderRepository repository;
  final AgentProviderType type;
  final AgentProviderConfigModel? provider;

  @override
  State<AgentProviderEditScreen> createState() =>
      _AgentProviderEditScreenState();
}

class _AgentProviderEditScreenState extends State<AgentProviderEditScreen> {
  late AgentProviderConfigModel? _provider = widget.provider;
  late final TextEditingController _displayNameController;
  late final TextEditingController _apiKeyController;
  late List<String> _models;
  late Map<String, dynamic> _savedDraft;
  bool _allowPop = false;
  bool _confirmingModels = false;
  bool _showCapabilities = false;
  TextEditingController? _providerNameController;
  TextEditingController? _baseUrlController;
  TextEditingController? _commandController;
  TextEditingController? _homePathController;
  TextEditingController? _defaultModelController;
  TextEditingController? _modelProviderController;
  TextEditingController? _sessionDirController;
  TextEditingController? _approvedToolsController;
  TextEditingController? _pluginsController;

  bool _enabled = true;
  bool _autoApprove = false;
  bool _clearApiKey = false;
  String _permissionMode = 'default';
  String _thinkingLevel = 'medium';
  String _trustMode = 'ask';
  String _modelApi = 'auto';
  Map<String, dynamic> _modelCompat = {};
  List<Map<String, dynamic>> _modelDefinitions = [];
  bool _saving = false;
  bool _testing = false;
  bool _refreshing = false;
  bool _deleting = false;
  String? _message;
  bool _messageIsError = false;

  AgentProviderType get _type => widget.type;
  bool get _busy =>
      _saving || _testing || _refreshing || _deleting || _confirmingModels;

  bool get _requiresApiKey =>
      _type != AgentProviderType.codex &&
      !_type.usesCliDefaults &&
      (_provider?.requiresApiKey ?? _type != AgentProviderType.deepSeekHarness);

  @override
  void initState() {
    super.initState();
    final provider = _provider;
    _displayNameController = TextEditingController(
      text: provider?.displayName ?? agentProviderTypeLabel(_type),
    );
    _apiKeyController = TextEditingController();
    _models = normalizeProviderModels(provider?.models ?? const []);
    _defaultModelController = TextEditingController(
      text: provider?.defaultModel ?? _models.firstOrNull ?? '',
    );
    _enabled = provider?.enabled ?? true;
    _autoApprove = provider?.autoApprove ?? false;
    _permissionMode = provider?.permissionMode ?? 'default';
    _thinkingLevel = provider?.thinkingLevel ?? 'medium';
    _trustMode = provider?.trustMode ?? 'ask';
    _modelApi = provider?.modelApi ?? 'auto';
    _modelCompat = Map<String, dynamic>.from(provider?.modelCompat ?? {});
    _modelDefinitions = [
      for (final item in provider?.modelDefinitions ?? <Map<String, dynamic>>[])
        Map<String, dynamic>.from(jsonDecode(jsonEncode(item)) as Map),
    ];
    _initializeTypeControllers(provider);
    _savedDraft = _draft().toJson();
    for (final controller in _controllers) {
      controller.addListener(_rebuildDraft);
    }
  }

  Iterable<TextEditingController> get _controllers => [
    _displayNameController,
    _apiKeyController,
    _providerNameController,
    _baseUrlController,
    _commandController,
    _homePathController,
    _defaultModelController,
    _modelProviderController,
    _sessionDirController,
    _approvedToolsController,
    _pluginsController,
  ].whereType<TextEditingController>();

  void _rebuildDraft() {
    if (mounted) setState(() {});
  }

  bool get _hasUnsavedChanges =>
      jsonEncode(_draft().toJson()) != jsonEncode(_savedDraft);

  Future<bool> _confirmReplaceModels() async {
    if (!_hasUnsavedChanges) return true;
    if (_confirmingModels) return false;
    setState(() => _confirmingModels = true);
    try {
      return await showSettingsConfirmDialog(
        context: context,
        title: AppText.current('替换模型列表'),
        message: AppText.current('模型列表将被替换，其他未保存修改会保留。刷新使用已保存的服务地址和密钥。'),
        confirmLabel: AppText.current('替换模型'),
        icon: Icons.refresh_rounded,
      );
    } finally {
      if (mounted) setState(() => _confirmingModels = false);
    }
  }

  Future<void> _confirmLeave() async {
    if (_saving || _testing || _refreshing || _deleting) return;
    final leave = await showSettingsConfirmDialog(
      context: context,
      title: AppText.current('放弃未保存修改'),
      message: AppText.current('当前修改尚未保存，确定返回吗？'),
      confirmLabel: AppText.current('放弃修改'),
    );
    if (!mounted || !leave) return;
    setState(() => _allowPop = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Navigator.of(context).pop();
    });
  }

  void _initializeTypeControllers(AgentProviderConfigModel? provider) {
    switch (_type) {
      case AgentProviderType.codex:
      case AgentProviderType.antigravity:
      case AgentProviderType.devecoCode:
        break;
      case AgentProviderType.openAiCompatible:
        _providerNameController = TextEditingController(
          text: provider?.providerName ?? '',
        );
        _baseUrlController = TextEditingController(text: provider?.baseUrl);
      case AgentProviderType.claudeCode:
        _baseUrlController = TextEditingController(text: provider?.baseUrl);
        _commandController = TextEditingController(
          text: provider?.command ?? 'claude',
        );
        _homePathController = TextEditingController(text: provider?.homePath);
      case AgentProviderType.piAgent:
        _baseUrlController = TextEditingController(text: provider?.baseUrl);
        _modelProviderController = TextEditingController(
          text: provider?.modelProvider ?? 'anthropic',
        );
        _sessionDirController = TextEditingController(
          text: provider?.sessionDir,
        );
        _approvedToolsController = TextEditingController(
          text: provider?.approvedTools.join('\n'),
        );
      case AgentProviderType.deepSeekHarness:
        _baseUrlController = TextEditingController(text: provider?.baseUrl);
        _commandController = TextEditingController(
          text: provider?.command ?? 'dsh',
        );
        _homePathController = TextEditingController(text: provider?.homePath);
        _pluginsController = TextEditingController(
          text: provider?.plugins.join('\n'),
        );
    }
  }

  @override
  void dispose() {
    for (final controller in _controllers) {
      controller.removeListener(_rebuildDraft);
      controller.dispose();
    }
    super.dispose();
  }

  AgentProviderConfigDraft _draft({
    String? model,
    List<Map<String, dynamic>>? definitions,
  }) {
    return AgentProviderConfigDraft(
      type: _type,
      displayName: _displayNameController.text,
      baseUrl: _baseUrlController?.text ?? '',
      apiKey: _requiresApiKey ? _apiKeyController.text : '',
      clearApiKey: _requiresApiKey && _clearApiKey,
      models: _models,
      providerName: _providerNameController?.text ?? '',
      enabled: _enabled,
      command: _commandController?.text ?? '',
      homePath: _homePathController?.text ?? '',
      defaultModel: model ?? _defaultModelController?.text ?? '',
      permissionMode: _permissionMode,
      autoApprove: _autoApprove,
      modelProvider: _modelProviderController?.text ?? '',
      modelApi: _modelApi,
      modelCompat: _modelCompat,
      modelDefinitions: definitions ?? _modelDefinitions,
      thinkingLevel: _thinkingLevel,
      sessionDir: _sessionDirController?.text ?? '',
      trustMode: _trustMode,
      approvedTools: _splitLines(_approvedToolsController?.text ?? ''),
      plugins: _splitLines(_pluginsController?.text ?? ''),
    );
  }

  Future<void> _save() async {
    if (_saving) {
      return;
    }
    if (_displayNameController.text.trim().isEmpty) {
      setState(() {
        _messageIsError = true;
        _message = AppText.current('请填写 Provider 名称。');
      });
      return;
    }
    setState(() {
      _saving = true;
      _message = null;
    });
    try {
      final current = _provider;
      final saved = current == null
          ? await widget.repository.create(
              widget.namespaceId,
              widget.config,
              _draft(),
            )
          : await widget.repository.update(
              widget.namespaceId,
              widget.config,
              current.id,
              _draft(),
            );
      if (!mounted) {
        return;
      }
      _provider = saved;
      _apiKeyController.clear();
      _clearApiKey = false;
      _models = normalizeProviderModels(saved.models);
      _savedDraft = _draft().toJson();
      setState(() {
        _messageIsError = false;
        _message = AppText.current('Provider 已保存。');
      });
    } catch (error) {
      _showError(error);
    } finally {
      if (mounted) {
        setState(() => _saving = false);
      }
    }
  }

  Future<void> _test() async {
    final provider = _provider;
    if (_testing || provider == null) {
      return;
    }
    setState(() {
      _testing = true;
      _message = null;
    });
    try {
      final result = await widget.repository.test(
        widget.config,
        provider.id,
        _draft(),
      );
      if (!mounted) {
        return;
      }
      if (_type != AgentProviderType.piAgent &&
          !_type.usesCliDefaults &&
          result.models.isNotEmpty &&
          await _confirmReplaceModels()) {
        if (!mounted) return;
        _models = normalizeProviderModels(result.models);
        if (_defaultModelController!.text.trim().isEmpty &&
            _models.isNotEmpty) {
          _defaultModelController!.text = _models.first;
        }
      }
      setState(() {
        _messageIsError = !result.ok;
        _message = result.message?.trim().isNotEmpty == true
            ? result.message
            : AppText.current(result.ok ? '连接可用。' : '连接测试失败。');
        if (_type.usesCliDefaults && _message != null) {
          _message = AppText.current(_message!);
        }
      });
    } catch (error) {
      _showError(error);
    } finally {
      if (mounted) {
        setState(() => _testing = false);
      }
    }
  }

  Future<void> _refreshModels() async {
    final provider = _provider;
    if (_refreshing || provider == null) {
      return;
    }
    if (!await _confirmReplaceModels() || !mounted || _refreshing) return;
    setState(() {
      _refreshing = true;
      _message = null;
    });
    try {
      final refreshed = await widget.repository.refreshModels(
        widget.namespaceId,
        widget.config,
        provider.id,
      );
      if (!mounted) {
        return;
      }
      _provider = refreshed;
      _models = normalizeProviderModels(refreshed.models);
      if (_defaultModelController!.text.trim().isEmpty) {
        _defaultModelController!.text =
            refreshed.defaultModel ?? _models.firstOrNull ?? '';
      }
      _savedDraft = {
        ..._savedDraft,
        'models': _models,
        'defaultModel': refreshed.defaultModel ?? _savedDraft['defaultModel'],
      };
      setState(() {
        _messageIsError = false;
        _message = AppText.current('模型列表已刷新。');
      });
    } catch (error) {
      _showError(error);
    } finally {
      if (mounted) {
        setState(() => _refreshing = false);
      }
    }
  }

  Future<void> _delete() async {
    final provider = _provider;
    if (_deleting || provider == null) {
      return;
    }
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: AppText.current('删除 Provider'),
      message: AppText.current('删除后，新会话将不能再使用这个 Provider。'),
      confirmLabel: AppText.current('删除'),
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );
    if (!confirmed || !mounted) {
      return;
    }
    setState(() => _deleting = true);
    try {
      await widget.repository.delete(
        widget.namespaceId,
        widget.config,
        provider.id,
      );
      if (mounted) {
        Navigator.of(context).pop(true);
      }
    } catch (error) {
      _showError(error);
      if (mounted) {
        setState(() => _deleting = false);
      }
    }
  }

  void _showError(Object error) {
    if (!mounted) {
      return;
    }
    setState(() {
      _messageIsError = true;
      _message = error.toString().replaceFirst('Exception: ', '');
    });
  }

  @override
  Widget build(BuildContext context) {
    final busy = _busy;
    return PopScope(
      canPop: _allowPop || (!busy && !_hasUnsavedChanges),
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_confirmLeave());
      },
      child: SettingsScaffold(
        scrollBodyBehindAppBar: true,
        appBar: AppFloatingAppBar(
          title: Text(
            _provider == null
                ? AppText.current('新增 Provider')
                : _displayNameController.text,
          ),
          actions: [
            if (_provider != null)
              IconButton(
                key: const ValueKey('delete-agent-provider-button'),
                tooltip: AppText.current('删除 Provider'),
                onPressed: busy ? null : () => unawaited(_delete()),
                icon: _deleting
                    ? const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.delete_outline_rounded),
              ),
          ],
        ),
        body: SettingsPageBody(
          children: [
            SettingsSectionLabel(AppText.current('基本信息')),
            SettingsPanel(
              children: [
                _field(
                  key: 'agent-provider-display-name-field',
                  controller: _displayNameController,
                  label: AppText.current('显示名称'),
                ),
                ..._typeFields(),
              ],
            ),
            if (!_type.usesCliDefaults) ...[
              const SettingsSectionGap(),
              SettingsSectionLabel(
                AppText.current(_requiresApiKey ? '认证与模型' : '模型'),
              ),
              SettingsPanel(
                children: [
                  if (_requiresApiKey) ...[
                    _field(
                      key: 'agent-provider-api-key-field',
                      controller: _apiKeyController,
                      label: 'API Key',
                      obscureText: true,
                      helperText: _provider?.hasApiKey == true
                          ? AppText.current('已保存密钥，留空会继续使用。')
                          : null,
                    ),
                    if (_provider?.hasApiKey == true)
                      SettingsSwitchRow(
                        icon: Icons.key_off_outlined,
                        title: AppText.current('清除已保存密钥'),
                        value: _clearApiKey,
                        onChanged: busy
                            ? null
                            : (value) => setState(() => _clearApiKey = value),
                      ),
                  ],
                  ProviderModelListEditor(
                    key: const ValueKey('agent-provider-models-field'),
                    models: _models,
                    enabled: !busy,
                    defaultModel: _defaultModelController?.text,
                    onDefaultChanged: _defaultModelController == null
                        ? null
                        : (value) => _defaultModelController!.text = value,
                    onChanged: (models) => setState(() => _models = models),
                    onEdit: _type == AgentProviderType.piAgent
                        ? _editPiModel
                        : null,
                  ),
                ],
              ),
            ],
            if (_provider != null &&
                _provider!.capabilities.features.memory) ...[
              const SettingsSectionGap(),
              SettingsSectionLabel(AppText.current('运行时能力')),
              SettingsPanel(
                children: [
                  SettingsActionRow(
                    key: const ValueKey('agent-provider-memory'),
                    icon: Icons.psychology_alt_outlined,
                    title: AppText.current('会话记忆'),
                    subtitle: AppText.current(
                      _provider!.enabled
                          ? '管理此 Provider 的记忆策略'
                          : 'Provider 已停用',
                    ),
                    onTap: !_provider!.enabled || busy
                        ? null
                        : () => Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (_) => CodexMemorySettingsScreen(
                                config: widget.config,
                                providerId: _provider!.id,
                                providerName: _provider!.displayName,
                              ),
                            ),
                          ),
                  ),
                ],
              ),
            ],
            if (_advancedFields().isNotEmpty) ...[
              const SettingsSectionGap(),
              ExpansionTile(
                key: const ValueKey('agent-provider-advanced-settings'),
                title: Text(AppText.current('高级设置')),
                maintainState: true,
                children: _advancedFields(),
              ),
            ],
            if (_message != null) ...[
              const SettingsSectionGap(),
              SettingsNotice(
                message: _message!,
                tone: _messageIsError
                    ? SettingsNoticeTone.danger
                    : SettingsNoticeTone.success,
              ),
            ],
            const SizedBox(height: 18),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                FilledButton.icon(
                  key: const ValueKey('save-agent-provider-button'),
                  onPressed: busy ? null : () => unawaited(_save()),
                  icon: _saving
                      ? const SizedBox.square(
                          dimension: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.save_outlined),
                  label: Text(AppText.current(_saving ? '保存中...' : '保存')),
                ),
                OutlinedButton.icon(
                  key: const ValueKey('test-agent-provider-button'),
                  onPressed: busy || _provider == null
                      ? null
                      : () => unawaited(_test()),
                  icon: _testing
                      ? const SizedBox.square(
                          dimension: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.network_check_rounded),
                  label: Text(AppText.current(_testing ? '测试中...' : '测试连接')),
                ),
                if (!_type.usesCliDefaults)
                  OutlinedButton.icon(
                    key: const ValueKey('refresh-agent-provider-models-button'),
                    onPressed: busy || _provider == null
                        ? null
                        : () => unawaited(_refreshModels()),
                    icon: _refreshing
                        ? const SizedBox.square(
                            dimension: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.refresh_rounded),
                    label: Text(
                      AppText.current(_refreshing ? '刷新中...' : '刷新模型'),
                    ),
                  ),
              ],
            ),
            if (_provider != null && !_type.usesCliDefaults) ...[
              const SettingsSectionGap(),
              ExpansionTile(
                key: const ValueKey('agent-provider-model-capabilities'),
                title: Text(AppText.current('模型能力')),
                onExpansionChanged: (value) =>
                    setState(() => _showCapabilities = value),
                children: [
                  if (_showCapabilities)
                    ProviderModelCapabilitiesPanel(
                      providerConfigId: _provider!.id,
                      models: _models,
                      loadCatalog: () =>
                          widget.repository.loadModelCatalog(widget.config),
                    ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }

  List<Widget> _typeFields() {
    final common = <Widget>[
      _enabledSwitch(),
      if (_baseUrlController != null)
        _field(
          key: 'agent-provider-base-url-field',
          controller: _baseUrlController!,
          label: 'Base URL',
          keyboardType: TextInputType.url,
          helperText: _type == AgentProviderType.piAgent
              ? AppText.current('填写模型 API 地址，留空使用提供方默认地址。')
              : null,
        ),
    ];
    switch (_type) {
      case AgentProviderType.codex:
        return [
          _enabledSwitch(),
          if (_provider != null)
            SettingsFormBlock(
              label: AppText.current('官方账号'),
              child: OfficialCodexAccountPanel(
                config: widget.config,
                providerId: _provider!.id,
                repository: widget.repository,
                providerEnabled: _provider!.enabled,
                pendingEnableSave: _enabled != _provider!.enabled,
              ),
            )
          else
            SettingsNotice(message: AppText.current('保存后即可登录官方 Codex 账号。')),
        ];
      case AgentProviderType.openAiCompatible:
        return [
          ...common,
          _field(
            key: 'agent-provider-provider-name-field',
            controller: _providerNameController!,
            label: AppText.current('Provider 标识'),
          ),
        ];
      case AgentProviderType.claudeCode:
      case AgentProviderType.deepSeekHarness:
      case AgentProviderType.devecoCode:
        return common;
      case AgentProviderType.antigravity:
        return [
          ...common,
          if (_provider != null)
            SettingsFormBlock(
              label: AppText.current('账号授权'),
              child: AntigravityAccountPanel(
                config: widget.config,
                providerId: _provider!.id,
                repository: widget.repository,
                providerEnabled: _provider!.enabled,
                pendingEnableSave: _enabled != _provider!.enabled,
              ),
            )
          else
            SettingsNotice(message: AppText.current('保存后即可登录 Antigravity 账号。')),
        ];
      case AgentProviderType.piAgent:
        return [
          ...common,
          _field(
            key: 'agent-provider-model-provider-field',
            controller: _modelProviderController!,
            label: AppText.current('模型厂商'),
          ),
          _dropdown(
            key: 'agent-provider-model-api-field',
            label: AppText.current('API 协议'),
            value: _modelApi,
            values: piModelApis,
            labels: const {'auto': '自动'},
            onChanged: (value) => setState(() => _modelApi = value),
          ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: Text(
              AppText.current(
                '自定义 OpenAI 地址默认使用 Chat Completions；也可明确选择 Responses。',
              ),
            ),
          ),
        ];
    }
  }

  List<Widget> _advancedFields() {
    switch (_type) {
      case AgentProviderType.codex:
      case AgentProviderType.openAiCompatible:
      case AgentProviderType.antigravity:
      case AgentProviderType.devecoCode:
        return const [];
      case AgentProviderType.claudeCode:
        return [
          _field(
            key: 'agent-provider-command-field',
            controller: _commandController!,
            label: AppText.current('命令'),
          ),
          _field(
            key: 'agent-provider-home-path-field',
            controller: _homePathController!,
            label: AppText.current('运行目录'),
          ),
          _dropdown(
            key: 'agent-provider-permission-mode-field',
            label: AppText.current('权限模式'),
            value: _permissionMode,
            values: const [
              'default',
              'acceptEdits',
              'bypassPermissions',
              'plan',
              'dontAsk',
              'auto',
            ],
            onChanged: (value) => setState(() => _permissionMode = value),
          ),
          Text(
            AppText.current(
              '工具授权由权限模式与允许规则决定。需要确认时，请在会话中处理授权请求。修改后请新建会话或切换 Provider，再重新发起任务。',
            ),
          ),
        ];
      case AgentProviderType.piAgent:
        return [
          _dropdown(
            key: 'agent-provider-thinking-level-field',
            label: AppText.current('推理强度'),
            value: _thinkingLevel,
            values: const [
              'off',
              'minimal',
              'low',
              'medium',
              'high',
              'xhigh',
              'max',
            ],
            onChanged: (value) => setState(() => _thinkingLevel = value),
          ),
          _field(
            key: 'agent-provider-session-dir-field',
            controller: _sessionDirController!,
            label: AppText.current('会话目录'),
          ),
          _dropdown(
            key: 'agent-provider-trust-mode-field',
            label: AppText.current('信任模式'),
            value: _trustMode,
            values: const ['ask', 'always', 'never'],
            labels: const {'ask': '询问', 'always': '始终信任', 'never': '从不信任'},
            onChanged: (value) => setState(() => _trustMode = value),
          ),
          _field(
            key: 'agent-provider-approved-tools-field',
            controller: _approvedToolsController!,
            label: AppText.current('允许工具'),
            minLines: 3,
            maxLines: 7,
            helperText: AppText.current('每行一个工具。'),
          ),
          PiCompatibilityEditor(
            value: _modelCompat,
            enabled: !_busy,
            onChanged: (value) => setState(() => _modelCompat = value),
          ),
        ];
      case AgentProviderType.deepSeekHarness:
        return [
          _field(
            key: 'agent-provider-command-field',
            controller: _commandController!,
            label: AppText.current('命令'),
          ),
          _field(
            key: 'agent-provider-home-path-field',
            controller: _homePathController!,
            label: AppText.current('运行目录'),
          ),
          _field(
            key: 'agent-provider-plugins-field',
            controller: _pluginsController!,
            label: AppText.current('插件'),
            minLines: 3,
            maxLines: 7,
            helperText: AppText.current('每行一个插件。'),
          ),
        ];
    }
  }

  Widget _enabledSwitch() {
    return SettingsSwitchRow(
      icon: Icons.power_settings_new_rounded,
      title: AppText.current('启用 Provider'),
      value: _enabled,
      onChanged: _busy ? null : (value) => setState(() => _enabled = value),
    );
  }

  Future<void> _editPiModel(String id) async {
    final definition = _modelDefinitions
        .where((model) => model['id'] == id)
        .firstOrNull;
    final edited = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (_) => PiModelEditDialog(
        id: id,
        definition: definition ?? const {},
        onLookup: () async {
          final provider = _modelProviderController?.text ?? '';
          final baseUrl = _baseUrlController?.text ?? '';
          final result = await widget.repository.lookupPiModelMetadata(
            widget.config,
            modelId: id,
            modelProvider: provider,
            baseUrl: baseUrl,
          );
          if (!mounted ||
              provider != _modelProviderController?.text ||
              baseUrl != _baseUrlController?.text) {
            throw StateError('model_metadata_query_changed');
          }
          return result;
        },
        onTest: _provider == null
            ? null
            : (model) async {
                final result = await widget.repository.test(
                  widget.config,
                  _provider!.id,
                  _draft(
                    model: id,
                    definitions: [
                      ..._modelDefinitions.where((item) => item['id'] != id),
                      model,
                    ],
                  ),
                );
                return AppText.current(
                  result.message ?? (result.ok ? '连接可用。' : '连接测试失败。'),
                );
              },
      ),
    );
    if (!mounted || edited == null) return;
    setState(
      () => _modelDefinitions = [
        ..._modelDefinitions.where((model) => model['id'] != id),
        if (edited.length > 1) edited,
      ],
    );
  }

  Widget _field({
    required String key,
    required TextEditingController controller,
    required String label,
    String? helperText,
    bool obscureText = false,
    int minLines = 1,
    int maxLines = 1,
    TextInputType? keyboardType,
  }) {
    return SettingsFormBlock(
      label: label,
      description: helperText,
      child: TextField(
        key: ValueKey(key),
        controller: controller,
        enabled: !_busy,
        obscureText: obscureText,
        minLines: obscureText ? 1 : minLines,
        maxLines: obscureText ? 1 : maxLines,
        keyboardType: keyboardType,
        decoration: const InputDecoration(isDense: true),
      ),
    );
  }

  Widget _dropdown({
    required String key,
    required String label,
    required String value,
    required List<String> values,
    required ValueChanged<String> onChanged,
    Map<String, String> labels = const {},
  }) {
    final safeValue = values.contains(value) ? value : values.first;
    return SettingsFormBlock(
      label: label,
      child: DropdownButtonFormField<String>(
        key: ValueKey(key),
        initialValue: safeValue,
        isExpanded: true,
        decoration: const InputDecoration(isDense: true),
        items: [
          for (final item in values)
            DropdownMenuItem(
              value: item,
              child: Text(AppText.current(labels[item] ?? item)),
            ),
        ],
        onChanged: _busy
            ? null
            : (value) {
                if (value != null) {
                  onChanged(value);
                }
              },
      ),
    );
  }
}

List<String> _splitLines(String source) {
  return source
      .split(RegExp(r'[\r\n,]+'))
      .map((item) => item.trim())
      .where((item) => item.isNotEmpty)
      .toList(growable: false);
}
