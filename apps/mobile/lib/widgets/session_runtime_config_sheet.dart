import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/provider_capabilities.dart';
import '../models/runtime_model_catalog.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_settings_style.dart';
import '../utils/model_display.dart';
import 'app_modal_bottom_sheet.dart';
import 'app_sheet_content.dart';

class SessionRuntimeConfigDraft {
  const SessionRuntimeConfigDraft({
    this.model,
    this.reasoningEffort,
    this.serviceTier,
    this.permissionMode,
  });

  final String? model;
  final String? reasoningEffort;
  final String? serviceTier;
  final String? permissionMode;

  /// 新建临时选择只属于这一次；不影响权限草稿或已有会话的运行配置。
  SessionRuntimeConfigDraft forNewSession() =>
      SessionRuntimeConfigDraft(permissionMode: permissionMode);

  /// 只补全空草稿的模型；目录刷新不能覆盖用户本次选择或替用户指定推理。
  SessionRuntimeConfigDraft withDefaultModel(String? defaultModel) {
    final normalized = defaultModel?.trim() ?? '';
    if ((model?.trim().isNotEmpty ?? false) || normalized.isEmpty) return this;
    return SessionRuntimeConfigDraft(
      model: normalized,
      reasoningEffort: reasoningEffort,
      serviceTier: serviceTier,
      permissionMode: permissionMode,
    );
  }

  String? validateForCreation({
    required bool assistantSession,
    required ProviderRuntimeConfigCapabilitiesModel capabilities,
    required List<RuntimeModelOptionModel> models,
  }) {
    final selectedModel = model?.trim() ?? '';
    if ((assistantSession || capabilities.model) && selectedModel.isEmpty) {
      return '请选择模型。';
    }
    final option = models.where((item) => item.id == selectedModel).firstOrNull;
    // 对话的空值表示省略推理参数，不使用模型目录中的默认强度补齐。
    if (!assistantSession &&
        capabilities.reasoningEffort &&
        reasoningEffortsForModel(option).isNotEmpty &&
        (reasoningEffort?.trim().isEmpty ?? true)) {
      return '请选择推理强度。';
    }
    return null;
  }

  // 只有 Provider 未提供有效默认模型时，才需要用户手动选择。
  String get modelLabel {
    final value = model?.trim();
    return value == null || value.isEmpty ? AppText.current('选择模型') : value;
  }

  String get reasoningEffortLabel {
    return reasoningEffortDisplayName(reasoningEffort);
  }

  bool get isFast => serviceTier == 'fast';

  String get serviceTierLabel {
    return isFast ? AppText.current('快速') : AppText.current('标准');
  }
}

enum SessionRuntimeConfigAction { apply, rebuild }

class SessionRuntimeConfigResult {
  const SessionRuntimeConfigResult({
    required this.action,
    required this.config,
  });

  final SessionRuntimeConfigAction action;
  final SessionRuntimeConfigDraft config;
}

String reasoningEffortDisplayName(String? value) {
  return AppText.reasoningEffortDisplayName(value);
}

String reasoningEffortCompactLabel(String? value) {
  return AppText.reasoningEffortCompactLabel(value);
}

String reasoningEffortLabelForModel(
  RuntimeModelOptionModel? model,
  String? effort,
) {
  final label = model?.reasoningEffortLabels[effort];
  return label != null && label != effort
      ? label
      : reasoningEffortCompactLabel(effort);
}

List<String> reasoningEffortsForModel(RuntimeModelOptionModel? model) {
  final metadata = model?.supportedReasoningEfforts ?? const <String>[];
  final result = <String>[];
  final seen = <String>{};
  for (final effort in metadata.take(32)) {
    final normalized = effort.trim();
    if (normalized.isNotEmpty &&
        normalized.length <= 64 &&
        seen.add(normalized)) {
      result.add(normalized);
    }
  }
  return result;
}

String? normalizeReasoningEffortForModel(
  String? effort,
  RuntimeModelOptionModel? model,
) {
  final normalized = effort?.trim();
  if (normalized == null || normalized.isEmpty) {
    return null;
  }
  return reasoningEffortsForModel(model).contains(normalized)
      ? normalized
      : null;
}

String? normalizeServiceTierForModel(
  String? serviceTier,
  RuntimeModelOptionModel? model,
) {
  if (serviceTier != 'fast') {
    return null;
  }
  return model?.supportedServiceTiers.contains('fast') == true ? 'fast' : null;
}

String? _normalizeKnownReasoningEffort(String? effort) {
  final normalized = effort?.trim();
  return normalized != null && normalized.isNotEmpty && normalized.length <= 64
      ? normalized
      : null;
}

Future<SessionRuntimeConfigResult?> showSessionRuntimeConfigSheet({
  required BuildContext context,
  required SessionRuntimeConfigDraft initialConfig,
  required String provider,
  required Future<List<RuntimeModelOptionModel>> Function() loadAvailableModels,
  Future<RuntimeModelProviderModel?> Function()? loadProviderCatalog,
  required String title,
  String? primaryLabel,
  String? secondaryLabel,
  bool preservePermissionMode = true,
  ProviderCapabilitiesModel? capabilities,
}) {
  final resolvedCapabilities =
      capabilities ??
      ProviderCapabilitiesModel.fallback(sessionProvider: provider);
  return showAppModalBottomSheet<SessionRuntimeConfigResult>(
    context: context,
    isScrollControlled: true,
    builder: (context) {
      return _SessionRuntimeConfigSheet(
        initialConfig: initialConfig,
        provider: provider,
        loadAvailableModels: loadAvailableModels,
        loadProviderCatalog: loadProviderCatalog,
        title: title,
        primaryLabel: primaryLabel,
        secondaryLabel: secondaryLabel,
        preservePermissionMode: preservePermissionMode,
        capabilities: resolvedCapabilities,
      );
    },
  );
}

class _SessionRuntimeConfigSheet extends StatefulWidget {
  const _SessionRuntimeConfigSheet({
    required this.initialConfig,
    required this.provider,
    required this.loadAvailableModels,
    this.loadProviderCatalog,
    required this.title,
    required this.preservePermissionMode,
    required this.capabilities,
    this.primaryLabel,
    this.secondaryLabel,
  });

  final SessionRuntimeConfigDraft initialConfig;
  final String provider;
  final Future<List<RuntimeModelOptionModel>> Function() loadAvailableModels;
  final Future<RuntimeModelProviderModel?> Function()? loadProviderCatalog;
  final String title;
  final String? primaryLabel;
  final String? secondaryLabel;
  final bool preservePermissionMode;
  final ProviderCapabilitiesModel capabilities;

  @override
  State<_SessionRuntimeConfigSheet> createState() =>
      _SessionRuntimeConfigSheetState();
}

class _SessionRuntimeConfigSheetState
    extends State<_SessionRuntimeConfigSheet> {
  String? _model;
  String? _reasoningEffort;
  String? _serviceTier;
  var _loadingModels = false;
  String? _modelLoadError;
  List<RuntimeModelOptionModel> _availableModels = const [];

  @override
  void initState() {
    super.initState();
    _model = _normalizeModel(widget.initialConfig.model);
    _reasoningEffort = _normalizeKnownReasoningEffort(
      widget.initialConfig.reasoningEffort,
    );
    _serviceTier = widget.initialConfig.serviceTier == 'fast' ? 'fast' : null;
    if (!widget.capabilities.runtimeConfig.reasoningEffort) {
      _reasoningEffort = null;
    }
    if (!widget.capabilities.runtimeConfig.serviceTier) {
      _serviceTier = null;
    }
    if (widget.capabilities.runtimeConfig.model) {
      _loadModels();
    }
  }

  String? _normalizeModel(String? value) {
    final model = value?.trim();
    return model == null || model.isEmpty ? null : model;
  }

  Future<void> _loadModels() async {
    setState(() {
      _loadingModels = true;
      _modelLoadError = null;
    });

    try {
      final providerCatalogLoader = widget.loadProviderCatalog;
      final providerCatalog = providerCatalogLoader == null
          ? null
          : await providerCatalogLoader();
      final models = providerCatalogLoader == null
          ? await widget.loadAvailableModels()
          : providerCatalog?.models ?? const <RuntimeModelOptionModel>[];
      if (!mounted) {
        return;
      }

      setState(() {
        _availableModels = models;
        final activeModel = _activeModelOption(models);
        _reasoningEffort = normalizeReasoningEffortForModel(
          _reasoningEffort,
          activeModel,
        );
        if (activeModel != null) {
          _serviceTier = normalizeServiceTierForModel(
            _serviceTier,
            activeModel,
          );
        }
        _loadingModels = false;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }

      setState(() {
        _availableModels = const [];
        // 模型目录不可用时保留会话已确认配置，但不展示新的 Fast 选择入口。
        _loadingModels = false;
        _modelLoadError = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  List<_ModelChoice> get _modelOptions {
    final options = <_ModelChoice>[];
    final seen = <String>{};

    void append({
      required String? value,
      required String? label,
      required String subtitle,
    }) {
      final model = _normalizeModel(value);
      if (model == null || seen.contains(model)) {
        return;
      }
      seen.add(model);
      options.add(
        _ModelChoice(
          id: model,
          label: compactModelLabel(_normalizeModel(label) ?? model),
          subtitle: subtitle,
        ),
      );
    }

    for (final model in _availableModels) {
      append(
        value: model.id,
        label: model.label,
        subtitle: _modelSourceLabel(model.source),
      );
    }

    // 当前会话可能使用过已下线或历史模型，只追加到末尾，避免点击选中后列表跳动。
    append(value: _model, label: _model, subtitle: AppText.current('当前会话模型'));

    return options;
  }

  String _modelSourceLabel(String source) {
    switch (source) {
      case 'codex':
        return AppText.current('Codex 模型列表');
      case 'config':
        return AppText.current('Gateway 模型列表');
      case 'history':
        return AppText.current('历史会话模型');
      default:
        return AppText.current('模型列表');
    }
  }

  RuntimeModelOptionModel? _findModelOption(
    String? model, [
    List<RuntimeModelOptionModel>? models,
  ]) {
    final normalizedModel = _normalizeModel(model);
    if (normalizedModel == null) {
      return null;
    }
    for (final item in models ?? _availableModels) {
      if (_normalizeModel(item.id) == normalizedModel) {
        return item;
      }
    }
    return null;
  }

  RuntimeModelOptionModel? _activeModelOption([
    List<RuntimeModelOptionModel>? models,
  ]) {
    final source = models ?? _availableModels;
    return _findModelOption(_model, source);
  }

  RuntimeModelOptionModel? get _activeSelectedModelOption =>
      _activeModelOption();

  bool get _supportsFast =>
      widget.capabilities.runtimeConfig.serviceTier &&
      !_loadingModels &&
      _modelLoadError == null &&
      _activeSelectedModelOption?.supportedServiceTiers.contains('fast') ==
          true;

  SessionRuntimeConfigDraft _currentConfig() {
    return SessionRuntimeConfigDraft(
      model: widget.capabilities.runtimeConfig.model ? _model : null,
      reasoningEffort: widget.capabilities.runtimeConfig.reasoningEffort
          ? normalizeReasoningEffortForModel(
              _reasoningEffort,
              _activeSelectedModelOption,
            )
          : null,
      serviceTier: widget.capabilities.runtimeConfig.serviceTier
          ? _serviceTier
          : null,
      permissionMode: widget.preservePermissionMode
          ? widget.initialConfig.permissionMode
          : null,
    );
  }

  void _selectModel(String model) {
    setState(() {
      _model = model;
      _reasoningEffort = normalizeReasoningEffortForModel(
        _reasoningEffort,
        _activeSelectedModelOption,
      );
      _serviceTier = normalizeServiceTierForModel(
        _serviceTier,
        _activeSelectedModelOption,
      );
    });
  }

  void _finish(SessionRuntimeConfigAction action) {
    Navigator.of(
      context,
    ).pop(SessionRuntimeConfigResult(action: action, config: _currentConfig()));
  }

  Widget _buildActions() {
    final buttons = <Widget>[
      if (widget.primaryLabel != null)
        FilledButton.icon(
          onPressed: () => _finish(SessionRuntimeConfigAction.apply),
          icon: const Icon(Icons.check_rounded),
          label: Text(widget.primaryLabel!),
        ),
      if (widget.secondaryLabel != null)
        OutlinedButton.icon(
          onPressed: () => _finish(SessionRuntimeConfigAction.rebuild),
          icon: const Icon(Icons.call_split_rounded),
          label: Text(widget.secondaryLabel!),
        ),
    ];
    return LayoutBuilder(
      builder: (context, constraints) {
        // 窄屏或大字号改为纵向操作，避免两个带图标的按钮挤压标签。
        if (buttons.length == 1 ||
            constraints.maxWidth < 320 ||
            MediaQuery.textScalerOf(context).scale(14) > 20) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < buttons.length; i++) ...[
                if (i > 0) const SizedBox(height: 8),
                buttons[i],
              ],
            ],
          );
        }
        return Row(
          children: [
            for (var i = 0; i < buttons.length; i++) ...[
              if (i > 0) const SizedBox(width: 10),
              Expanded(child: buttons[i]),
            ],
          ],
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(
          left: 20,
          right: 20,
          top: 0,
          bottom: MediaQuery.viewInsetsOf(context).bottom + 20,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // 操作区固定在正文外，长模型列表只滚动内容，不把确认按钮推离屏幕。
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    AppSheetHeader(
                      title: widget.title,
                      leading: Icon(
                        Icons.tune_rounded,
                        color: colorScheme.primary,
                      ),
                      padding: EdgeInsets.zero,
                    ),
                    if (widget.capabilities.runtimeConfig.model) ...[
                      const SizedBox(height: 18),
                      Text(
                        context.tr('模型'),
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 10),
                      if (_loadingModels)
                        const _ModelLoadingTile()
                      else if (_modelLoadError != null)
                        _ModelErrorTile(
                          message: _modelLoadError!,
                          onRetry: _loadModels,
                        ),
                      for (final model in _modelOptions)
                        _ModelOptionTile(
                          label: model.label,
                          subtitle: model.subtitle,
                          selected: _model == model.id,
                          onTap: () => _selectModel(model.id),
                        ),
                    ],
                    if (_supportsFast) ...[
                      const SizedBox(height: 10),
                      Text(
                        context.tr('速度'),
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 10),
                      _ModelOptionTile(
                        label: context.tr('标准'),
                        subtitle: context.tr('默认用量'),
                        selected: _serviceTier == null,
                        onTap: () => setState(() => _serviceTier = null),
                      ),
                      _ModelOptionTile(
                        label: context.tr('快速'),
                        subtitle: context.tr('响应更快，用量更高'),
                        selected: _serviceTier == 'fast',
                        onTap: () => setState(() => _serviceTier = 'fast'),
                      ),
                    ],
                    if (widget.capabilities.runtimeConfig.reasoningEffort) ...[
                      const SizedBox(height: 18),
                      Text(
                        context.tr('推理强度'),
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final item in reasoningEffortsForModel(
                            _activeSelectedModelOption,
                          ))
                            _EffortChip(
                              label: reasoningEffortLabelForModel(
                                _activeSelectedModelOption,
                                item,
                              ),
                              selected: _reasoningEffort == item,
                              onSelected: () =>
                                  setState(() => _reasoningEffort = item),
                            ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
            if (widget.primaryLabel != null ||
                widget.secondaryLabel != null) ...[
              const SizedBox(height: 16),
              _buildActions(),
            ],
          ],
        ),
      ),
    );
  }
}

class _ModelChoice {
  const _ModelChoice({
    required this.id,
    required this.label,
    required this.subtitle,
  });

  final String id;
  final String label;
  final String subtitle;
}

class _ModelOptionTile extends StatelessWidget {
  const _ModelOptionTile({
    required this.label,
    required this.subtitle,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final String subtitle;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        onTap: onTap,
        borderRadius: AppSettingsStyle.controlRadius,
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
          decoration: BoxDecoration(
            color: selected
                ? tokens.accentSoft.withValues(alpha: 0.56)
                : Colors.transparent,
            borderRadius: AppSettingsStyle.controlRadius,
          ),
          child: Row(
            children: [
              Icon(
                selected
                    ? Icons.radio_button_checked_rounded
                    : Icons.radio_button_unchecked_rounded,
                size: 19,
                color: selected ? tokens.accent : colorScheme.onSurfaceVariant,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                        letterSpacing: 0,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ModelLoadingTile extends StatelessWidget {
  const _ModelLoadingTile();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(12, 11, 12, 11),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.12),
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        children: [
          SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color: colorScheme.primary,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              context.tr('正在读取模型列表'),
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ModelErrorTile extends StatelessWidget {
  const _ModelErrorTile({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(12, 10, 10, 10),
      decoration: BoxDecoration(
        color: colorScheme.errorContainer.withValues(alpha: 0.32),
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        children: [
          Icon(Icons.error_outline_rounded, size: 19, color: colorScheme.error),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              AppText.modelFallbackNotice(message),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: colorScheme.onErrorContainer,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          TextButton(onPressed: onRetry, child: Text(context.trCompact('重试'))),
        ],
      ),
    );
  }
}

class _EffortChip extends StatelessWidget {
  const _EffortChip({
    required this.label,
    required this.selected,
    required this.onSelected,
  });

  final String label;
  final bool selected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) {
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      onSelected: (_) => onSelected(),
    );
  }
}
