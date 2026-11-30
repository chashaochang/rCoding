import 'package:flutter/material.dart';

import '../models/provider_capabilities.dart';
import '../models/runtime_model_catalog.dart';
import 'session_permission_selector.dart';
import 'session_runtime_config_sheet.dart';
import 'session_runtime_quick_selector.dart';

/// 新建草稿与会话页共用快捷面板；权限仍由独立入口管理。
class SessionCreationRuntimeSelector extends StatefulWidget {
  const SessionCreationRuntimeSelector({
    super.key,
    required this.config,
    required this.providerConfigId,
    required this.capabilities,
    required this.assistantSession,
    required this.enabled,
    required this.loadAvailableModels,
    required this.loadProviderCatalog,
    this.onRefreshCatalog,
    this.unifiedPanel = false,
    this.providerHint,
    required this.onChanged,
  });

  final SessionRuntimeConfigDraft config;
  final String? providerConfigId;
  final ProviderRuntimeConfigCapabilitiesModel capabilities;
  final bool assistantSession;
  final bool enabled;
  final Future<List<RuntimeModelOptionModel>> Function() loadAvailableModels;
  final Future<RuntimeModelProviderModel?> Function() loadProviderCatalog;
  final Future<RuntimeModelProviderModel?> Function()? onRefreshCatalog;
  final bool unifiedPanel;
  final String? providerHint;
  final ValueChanged<SessionRuntimeConfigDraft> onChanged;

  @override
  State<SessionCreationRuntimeSelector> createState() =>
      _SessionCreationRuntimeSelectorState();
}

class _SessionCreationRuntimeSelectorState
    extends State<SessionCreationRuntimeSelector> {
  Future<RuntimeModelProviderModel?>? _catalog;

  @override
  void initState() {
    super.initState();
    _warmCatalog();
  }

  @override
  void didUpdateWidget(covariant SessionCreationRuntimeSelector oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.providerConfigId != widget.providerConfigId) _catalog = null;
    if (!oldWidget.enabled ||
        oldWidget.providerConfigId != widget.providerConfigId) {
      _warmCatalog();
    }
  }

  void _warmCatalog() {
    if (!widget.enabled ||
        !(widget.assistantSession ||
            widget.capabilities.model ||
            widget.capabilities.reasoningEffort ||
            widget.capabilities.serviceTier)) {
      return;
    }
    // 缓存仅属于当前草稿和 Provider；预取失败后下次点击仍可重试。
    _readCatalog().ignore();
  }

  Future<RuntimeModelProviderModel?> _readCatalog({bool forceRefresh = false}) {
    if (forceRefresh) {
      _catalog = null;
    }
    final loader = forceRefresh
        ? (widget.onRefreshCatalog ?? widget.loadProviderCatalog)
        : widget.loadProviderCatalog;
    final request = _catalog ??= loader();
    request.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {
        if (identical(_catalog, request)) _catalog = null;
      },
    );
    return request;
  }

  Future<RuntimeModelProviderModel?> _loadProviderCatalog({
    bool forceRefresh = false,
  }) async {
    final providerId = widget.providerConfigId;
    final catalog = await _readCatalog(forceRefresh: forceRefresh);
    // 目录可能迟到；使用当前草稿补空值，不能覆盖期间已修改的模型或权限。
    if (!mounted ||
        providerId != widget.providerConfigId ||
        ModalRoute.of(context)?.isCurrent == false) {
      return catalog;
    }
    final withDefault = widget.config.withDefaultModel(
      catalog?.defaultModelOption?.id,
    );
    if (!identical(widget.config, withDefault)) widget.onChanged(withDefault);
    return catalog;
  }

  @override
  Widget build(BuildContext context) {
    final supportsModel = widget.assistantSession || widget.capabilities.model;
    final supportsReasoning =
        widget.assistantSession || widget.capabilities.reasoningEffort;
    final supportsFast =
        widget.assistantSession || widget.capabilities.serviceTier;
    final hasRuntime = supportsModel || supportsReasoning || supportsFast;
    final hasPermission =
        !widget.assistantSession &&
        widget.capabilities.permissionModes.isNotEmpty;
    if (!hasRuntime && !hasPermission) return const SizedBox.shrink();

    return Row(
      key: const ValueKey('session-creation-runtime-selector'),
      mainAxisSize: MainAxisSize.min,
      children: [
        if (hasRuntime)
          Flexible(
            child: Align(
              widthFactor: 1,
              alignment: AlignmentDirectional.centerEnd,
              child: SessionRuntimeQuickSelector(
                unifiedPanel: widget.unifiedPanel,
                providerHint: widget.providerHint,
                providerConfigId: widget.providerConfigId,
                // 默认模型已写入本次草稿，界面与创建请求使用同一个值。
                modelLabel: widget.config.modelLabel,
                selectedModel: widget.config.model,
                effectiveModel: widget.config.model ?? '',
                reasoningEffort: widget.config.reasoningEffort,
                serviceTier: widget.config.serviceTier,
                includePermissionMode: false,
                supportsModel: supportsModel,
                supportsReasoningEffort: supportsReasoning,
                allowUnsetReasoning: widget.assistantSession,
                openModelsWhenUnset: true,
                supportsServiceTier: supportsFast,
                showContextUsage: false,
                enabled: widget.enabled,
                loadAvailableModels: widget.loadAvailableModels,
                loadProviderCatalog: _loadProviderCatalog,
                onRefreshCatalog: () =>
                    _loadProviderCatalog(forceRefresh: true),
                onSelected: (selection) async {
                  // 共用面板不编辑权限，不能用其空值覆盖已有权限草稿。
                  widget.onChanged(
                    SessionRuntimeConfigDraft(
                      model: selection.model,
                      reasoningEffort: selection.reasoningEffort,
                      serviceTier: selection.serviceTier,
                      permissionMode: widget.config.permissionMode,
                    ),
                  );
                },
              ),
            ),
          ),
        if (hasPermission)
          SessionPermissionQuickSelector(
            permissionMode: widget.config.permissionMode,
            enabled: widget.enabled,
            supported: true,
            allowedModes: widget.capabilities.permissionModes,
            appliesNextTurn: false,
            onSelected: (permissionMode) async => widget.onChanged(
              SessionRuntimeConfigDraft(
                model: widget.config.model,
                reasoningEffort: widget.config.reasoningEffort,
                serviceTier: widget.config.serviceTier,
                permissionMode: permissionMode,
              ),
            ),
          ),
      ],
    );
  }
}
