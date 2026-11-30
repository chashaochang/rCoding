import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../models/provider_capabilities.dart';
import '../models/runtime_model_catalog.dart';
import '../services/agent_provider_repository.dart';
import '../services/gateway_api_exception.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import 'agent_provider_card.dart';
import 'app_modal_bottom_sheet.dart';
import 'app_sheet_content.dart';
import 'session_provider_model_picker.dart';
import 'session_provider_text_button.dart';

class SessionProviderSelection {
  const SessionProviderSelection({
    required this.provider,
    required this.label,
    this.capabilities = const ProviderCapabilitiesModel.safe(),
    this.providerConfigId,
    this.providerType,
    this.defaultModel,
    this.modelSelection,
  });

  final String provider;
  final String label;
  final ProviderCapabilitiesModel capabilities;
  final String? providerConfigId;
  final AgentProviderType? providerType;
  final String? defaultModel;
  final SessionProviderModelSelection? modelSelection;
}

class SessionProviderSelector extends StatefulWidget {
  const SessionProviderSelector({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.repository,
    required this.selectedProvider,
    required this.onChanged,
    required this.onReadyChanged,
    this.selectedProviderConfigId,
    this.enabled = true,
    this.compact = false,
    this.textOnly = false,
    this.sessionType = 'development',
    this.selectedModel,
    this.loadModelCatalog,
  });

  final String namespaceId;
  final AuthConfig config;
  final AgentProviderRepository repository;
  final String selectedProvider;
  final String? selectedProviderConfigId;
  final ValueChanged<SessionProviderSelection> onChanged;
  final ValueChanged<bool> onReadyChanged;
  final bool enabled;
  final bool compact;
  final bool textOnly;
  final String sessionType;
  final String? selectedModel;
  final Future<RuntimeModelCatalogModel> Function()? loadModelCatalog;

  @override
  State<SessionProviderSelector> createState() =>
      _SessionProviderSelectorState();
}

class _SessionProviderSelectorState extends State<SessionProviderSelector> {
  List<AgentProviderConfigModel> _providers = const [];
  bool _loading = true;
  String? _error;
  String? _selectedConfigId;
  int _loadGeneration = 0;
  bool _choosingModel = false;
  bool _modelPickerOpen = false;
  bool _modelLoadFailed = false;

  @override
  void initState() {
    super.initState();
    _selectedConfigId = widget.selectedProviderConfigId;
    final cached = widget.repository.peek(
      widget.namespaceId,
      widget.config,
      freshOnly: true,
    );
    if (cached != null) {
      // 先呈现有效缓存，不闪回加载占位；选择与就绪仍由本次 load 确认。
      _providers = _availableProviders(cached);
      _selectedConfigId =
          _resolveSelection(_providers)?.id ?? _selectedConfigId;
      _loading = false;
    }
    unawaited(_load(keepVisible: cached != null));
  }

  @override
  void didUpdateWidget(covariant SessionProviderSelector oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.namespaceId != widget.namespaceId ||
        oldWidget.config.baseUrl != widget.config.baseUrl ||
        oldWidget.config.lanBaseUrl != widget.config.lanBaseUrl ||
        oldWidget.config.connectionMode != widget.config.connectionMode ||
        oldWidget.config.username != widget.config.username ||
        oldWidget.config.token != widget.config.token ||
        oldWidget.repository != widget.repository) {
      _selectedConfigId = widget.selectedProviderConfigId;
      _choosingModel = false;
      _modelPickerOpen = false;
      unawaited(_load(forceRefresh: true));
      return;
    }
    if (oldWidget.selectedProviderConfigId != widget.selectedProviderConfigId ||
        oldWidget.selectedProvider != widget.selectedProvider ||
        oldWidget.sessionType != widget.sessionType) {
      // 回填刚发给父级的选择不是一次新选择，避免二次加载和 ready 抖动。
      final selectionEcho =
          !_loading &&
          _error == null &&
          oldWidget.sessionType == widget.sessionType &&
          widget.selectedProviderConfigId == _selectedConfigId &&
          _providers.any(
            (provider) =>
                provider.id == _selectedConfigId &&
                provider.sessionProvider == widget.selectedProvider,
          );
      if (selectionEcho) return;
      _selectedConfigId = widget.selectedProviderConfigId;
      // “重新发起”回填会在当前页面替换选择；复用 30 秒缓存即可，无额外网络放大。
      unawaited(_load());
    }
  }

  List<AgentProviderConfigModel> _availableProviders(
    List<AgentProviderConfigModel> providers,
  ) => providers
      .where(
        (provider) =>
            provider.enabled &&
            provider.capabilities.supportsSessionType(widget.sessionType),
      )
      .toList(growable: false);

  Future<void> _load({
    bool forceRefresh = false,
    bool keepVisible = false,
  }) async {
    final generation = ++_loadGeneration;
    if (mounted) {
      setState(() {
        _loading = !keepVisible;
        _error = null;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && generation == _loadGeneration && _loading) {
          widget.onReadyChanged(false);
        }
      });
    }
    try {
      final providers = await widget.repository.load(
        widget.namespaceId,
        widget.config,
        forceRefresh: forceRefresh,
      );
      // 切换空间/认证/选择后，迟到的旧名单与错误都不能覆盖当前默认。
      if (!mounted || generation != _loadGeneration) {
        return;
      }
      final enabledProviders = _availableProviders(providers);
      final selected = _resolveSelection(enabledProviders);
      setState(() {
        _providers = enabledProviders;
        _selectedConfigId = selected?.id ?? _selectedConfigId;
        _loading = false;
      });
      if (selected == null) {
        widget.onReadyChanged(false);
      } else {
        _emitProvider(selected);
        widget.onReadyChanged(true);
      }
    } on GatewayApiException catch (error) {
      if (!mounted || generation != _loadGeneration) {
        return;
      }
      setState(() {
        _loading = false;
        _error = error.message;
      });
      widget.onReadyChanged(false);
    } catch (error) {
      if (!mounted || generation != _loadGeneration) {
        return;
      }
      setState(() {
        _loading = false;
        _error = error.toString().replaceFirst('Exception: ', '');
      });
      widget.onReadyChanged(false);
    }
  }

  AgentProviderConfigModel? _resolveSelection(
    List<AgentProviderConfigModel> providers,
  ) {
    final selectedId = _selectedConfigId?.trim() ?? '';
    if (selectedId.isNotEmpty) {
      for (final provider in providers) {
        if (provider.id == selectedId) {
          return provider;
        }
      }
      return null;
    }
    if (widget.selectedProvider == 'codex') {
      final compatible = providers
          .where((p) => p.type == AgentProviderType.openAiCompatible)
          .firstOrNull;
      if (compatible != null) return compatible;
    }
    for (final provider in providers) {
      if (provider.sessionProvider == widget.selectedProvider) {
        return provider;
      }
    }
    return providers.firstOrNull;
  }

  void _emitProvider(
    AgentProviderConfigModel provider, {
    SessionProviderModelSelection? modelSelection,
  }) {
    widget.onChanged(
      SessionProviderSelection(
        provider: provider.sessionProvider,
        providerConfigId: provider.id,
        providerType: provider.type,
        label: provider.displayName,
        capabilities:
            modelSelection?.provider.capabilities ?? provider.capabilities,
        modelSelection: modelSelection,
        // 失效的默认值不能变成新会话的隐式模型选择。
        defaultModel: provider.models.contains(provider.defaultModel?.trim())
            ? provider.defaultModel!.trim()
            : null,
      ),
    );
  }

  Future<void> _chooseProvider() async {
    if (!widget.enabled || _providers.isEmpty || _choosingModel) {
      return;
    }
    if (widget.loadModelCatalog != null) {
      await _chooseProviderModel();
      return;
    }
    final generation = _loadGeneration;
    final selected = await showAppModalBottomSheet<AgentProviderConfigModel>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListView(
          key: const ValueKey('session-provider-options'),
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
          children: [
            AppSheetHeader(
              title: context.tr('选择 Provider'),
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
            ),
            for (final provider in _providers)
              AppSheetOption(
                key: ValueKey('session-provider-option-${provider.id}'),
                leading: Icon(agentProviderTypeIcon(provider.type)),
                title: Text(provider.displayName),
                subtitle: Text(agentProviderTypeLabel(provider.type)),
                selected: provider.id == _selectedConfigId,
                onTap: () => Navigator.of(context).pop(provider),
              ),
          ],
        ),
      ),
    );
    if (selected == null || !mounted || generation != _loadGeneration) {
      return;
    }
    setState(() => _selectedConfigId = selected.id);
    _emitProvider(selected);
    widget.onReadyChanged(true);
  }

  Future<void> _chooseProviderModel() async {
    final generation = _loadGeneration;
    setState(() {
      _choosingModel = true;
      _modelLoadFailed = false;
    });
    try {
      final catalog = await widget.loadModelCatalog!();
      if (!mounted ||
          generation != _loadGeneration ||
          !widget.enabled ||
          ModalRoute.of(context)?.isCurrent == false) {
        return;
      }
      final availableIds = _providers.map((item) => item.id).toSet();
      final providers = catalog.providers
          .where(
            (item) =>
                item.enabled &&
                availableIds.contains(item.providerConfigId) &&
                item.capabilities.supportsSessionType(widget.sessionType),
          )
          .toList(growable: false);
      // 面板已可操作时停止入口的加载动画，避免被遮挡的进度指示器持续耗电。
      setState(() => _modelPickerOpen = true);
      final picked =
          await showAppModalBottomSheet<SessionProviderModelSelection>(
            context: context,
            isScrollControlled: true,
            showDragHandle: true,
            builder: (context) => SafeArea(
              top: false,
              child: LayoutBuilder(
                // 弹层外壳已经消耗键盘与安全区；用剩余约束避免列表被裁掉却无法滚达。
                builder: (context, constraints) => SessionProviderModelPicker(
                  providers: providers,
                  selectedProviderConfigId: _selectedConfigId,
                  selectedModel: widget.selectedModel,
                  maxHeight: constraints.maxHeight.clamp(0.0, 480.0),
                  onSelected: (selection) =>
                      Navigator.of(context).pop(selection),
                ),
              ),
            ),
          );
      if (picked == null || !mounted || generation != _loadGeneration) return;
      final provider = _providers
          .where((item) => item.id == picked.provider.providerConfigId)
          .firstOrNull;
      if (provider == null) return;
      setState(() => _selectedConfigId = provider.id);
      _emitProvider(provider, modelSelection: picked);
      widget.onReadyChanged(true);
    } catch (_) {
      if (mounted && generation == _loadGeneration) {
        setState(() => _modelLoadFailed = true);
      }
    } finally {
      if (mounted && generation == _loadGeneration) {
        setState(() {
          _choosingModel = false;
          _modelPickerOpen = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.textOnly) {
      final selected = _providers
          .where((provider) => provider.id == _selectedConfigId)
          .firstOrNull;
      final label = _loading
          ? context.tr('正在加载 Provider...')
          : _error != null
          ? context.tr('Provider 加载失败')
          : selected?.displayName ??
                context.tr(
                  _selectedConfigId?.isNotEmpty == true
                      ? '原 Provider 不可用，请重新选择'
                      : '没有可用的 Provider',
                );
      return SessionProviderTextButton(
        label: label,
        loading: _loading || (_choosingModel && !_modelPickerOpen),
        retry: _error != null,
        onPressed: !widget.enabled || _loading || _choosingModel
            ? null
            : _error != null
            ? () => unawaited(_load(forceRefresh: true))
            : _providers.isEmpty
            ? null
            : () => unawaited(_chooseProvider()),
      );
    }
    if (_loading) {
      return _SelectorShell(
        compact: widget.compact,
        icon: const SizedBox.square(
          dimension: 16,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
        label: AppText.current('正在加载 Provider...'),
        // 空副标题保留结果行的高度，避免冷启动结果返回时弹层跳动。
        subtitle: '',
      );
    }
    if (_error != null) {
      return _SelectorShell(
        compact: widget.compact,
        icon: const Icon(Icons.error_outline_rounded, size: 18),
        label: AppText.current('Provider 加载失败'),
        trailing: IconButton(
          tooltip: AppText.current('重新加载'),
          onPressed: () => unawaited(_load(forceRefresh: true)),
          icon: const Icon(Icons.refresh_rounded, size: 18),
        ),
      );
    }
    final selected = _providers
        .where((provider) => provider.id == _selectedConfigId)
        .firstOrNull;
    if (selected == null) {
      return InkWell(
        key: const ValueKey('session-provider-selector'),
        borderRadius: AppSettingsStyle.controlRadius,
        onTap: widget.enabled && _providers.isNotEmpty
            ? () => unawaited(_chooseProvider())
            : null,
        child: _SelectorShell(
          compact: widget.compact,
          icon: const Icon(Icons.warning_amber_rounded, size: 18),
          label: AppText.current(
            _selectedConfigId?.isNotEmpty == true
                ? '原 Provider 不可用，请重新选择'
                : '没有可用的 Provider',
          ),
          trailing: _providers.isNotEmpty
              ? const Icon(Icons.expand_more_rounded, size: 20)
              : null,
        ),
      );
    }
    return Material(
      color: Colors.transparent,
      child: InkWell(
        key: const ValueKey('session-provider-selector'),
        onTap: widget.enabled ? () => unawaited(_chooseProvider()) : null,
        borderRadius: AppSettingsStyle.controlRadius,
        child: _SelectorShell(
          compact: widget.compact,
          icon: Icon(agentProviderTypeIcon(selected.type), size: 18),
          label: widget.loadModelCatalog == null
              ? selected.displayName
              : '${selected.displayName} / ${widget.selectedModel?.trim().isNotEmpty == true ? widget.selectedModel : context.tr('选择模型')}',
          subtitle: _modelLoadFailed
              ? context.tr('模型加载失败，请重试')
              : agentProviderTypeLabel(selected.type),
          trailing: _choosingModel && !_modelPickerOpen
              ? const SizedBox.square(
                  dimension: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.expand_more_rounded, size: 20),
        ),
      ),
    );
  }
}

class _SelectorShell extends StatelessWidget {
  const _SelectorShell({
    required this.compact,
    required this.icon,
    required this.label,
    this.subtitle,
    this.trailing,
  });

  final bool compact;
  final Widget icon;
  final String label;
  final String? subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      constraints: BoxConstraints(minHeight: compact ? 42 : 48),
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 10 : 12,
        vertical: compact ? 7 : 9,
      ),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        children: [
          icon,
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(
                    context,
                  ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700),
                ),
                if (subtitle != null && !compact)
                  Text(
                    subtitle!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: colors.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
          ),
          ?trailing,
        ],
      ),
    );
  }
}
