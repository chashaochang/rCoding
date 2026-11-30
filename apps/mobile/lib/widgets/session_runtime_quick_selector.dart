import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/runtime_model_catalog.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/model_display.dart';
import 'context_window_usage_indicator.dart';
import 'provider_icon.dart';
import 'session_reasoning_effort_icon.dart';
import 'session_runtime_config_sheet.dart';
import 'session_runtime_control_panel.dart';
import 'session_runtime_model_panel.dart';
import 'session_runtime_panel_surface.dart';
import 'session_runtime_unified_panel.dart';
import 'session_selection_label.dart';

class SessionRuntimeQuickSelector extends StatefulWidget {
  const SessionRuntimeQuickSelector({
    super.key,
    this.providerConfigId,
    required this.modelLabel,
    required this.selectedModel,
    required this.effectiveModel,
    required this.reasoningEffort,
    this.serviceTier,
    this.permissionMode,
    this.includePermissionMode = true,
    this.supportsModel = true,
    this.supportsReasoningEffort = true,
    this.allowUnsetReasoning = false,
    this.openModelsWhenUnset = false,
    this.showModelSelector = true,
    this.startWithModels = false,
    this.supportsServiceTier = true,
    this.showContextUsage = true,
    this.minAnchorHeight = 36,
    this.menuHorizontalInset = 0,
    this.menuMaxWidth = double.infinity,
    this.unifiedPanel = false,
    this.alignMenuToStart = false,
    this.providerHint,
    this.contextUsedTokens,
    this.contextWindowTokens = 0,
    required this.enabled,
    required this.loadAvailableModels,
    this.loadProviderCatalog,
    this.onRefreshCatalog,
    required this.onSelected,
  });

  final String modelLabel;
  final String? providerConfigId;
  final String? selectedModel;
  final String effectiveModel;
  final String? reasoningEffort;
  final String? serviceTier;
  final String? permissionMode;
  final bool includePermissionMode;
  final bool supportsModel;
  final bool supportsReasoningEffort;
  // 对话可省略上游推理参数；与模型原生的 none/off 档位不同。
  final bool allowUnsetReasoning;
  final bool openModelsWhenUnset;
  final bool showModelSelector;
  final bool startWithModels;
  final bool supportsServiceTier;
  final bool showContextUsage;
  // 设置表单使用更大的触控区域，会话工具栏继续保留紧凑高度。
  final double minAnchorHeight;
  // 设置页面的悬浮面板保留侧边安全距离，聊天区沿用默认全宽展示。
  final double menuHorizontalInset;
  final double menuMaxWidth;
  final bool unifiedPanel;
  // 左对齐表单入口开启后贴齐锚点起始侧，会话工具栏默认贴齐视口右侧安全线。
  final bool alignMenuToStart;
  final String? providerHint;
  final int? contextUsedTokens;
  final int contextWindowTokens;
  final bool enabled;
  final Future<List<RuntimeModelOptionModel>> Function() loadAvailableModels;
  final Future<RuntimeModelProviderModel?> Function()? loadProviderCatalog;
  final Future<RuntimeModelProviderModel?> Function()? onRefreshCatalog;
  final Future<void> Function(SessionRuntimeConfigDraft config) onSelected;

  @override
  State<SessionRuntimeQuickSelector> createState() =>
      _SessionRuntimeQuickSelectorState();
}

class _SessionRuntimeQuickSelectorState
    extends State<SessionRuntimeQuickSelector> {
  static const double _menuTextMaxWidth = 184;
  static const double _anchorMaxWidth = 320;
  static const double _menuMaxHeight = 360;
  static const double _unifiedMenuMaxHeight = 416;
  static const double _unifiedCardMaxWidth = 280;
  static const double _unifiedDefaultInset = AppLayoutTokens.spaceLg;
  static const double _unifiedTrailingSnapAllowance = 120;
  static const ValueKey<String> _indicatorKey = ValueKey(
    'session-runtime-selector-indicator',
  );
  final GlobalKey _anchorButtonKey = GlobalKey();
  final MenuController _menuController = MenuController();
  final MenuController _contextUsageMenuController = MenuController();
  Rect? _anchorRectInOverlay;
  List<RuntimeModelOptionModel> _availableModels = const [];
  RuntimeModelProviderModel? _providerCatalog;
  bool _hasLoadedCatalog = false;
  bool _loading = false;
  bool _refreshing = false;
  bool _loadFailed = false;
  bool _showModels = false;
  bool _savingModel = false;
  bool _menuOpen = false;
  int _modelLoadGeneration = 0;
  Timer? _selectionCloseTimer;
  int _selectionGeneration = 0;
  String? _feedbackModel;

  void _cancelSelectionClose() {
    _selectionCloseTimer?.cancel();
    _selectionCloseTimer = null;
    _selectionGeneration += 1;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (ModalRoute.of(context)?.isCurrent == false) {
      _cancelSelectionClose();
      _savingModel = false;
      _feedbackModel = null;
    }
  }

  @override
  void dispose() {
    _cancelSelectionClose();
    super.dispose();
  }

  Future<void> _saveWithFeedback(
    Future<void> Function() save, {
    bool closeAfterSelection = false,
  }) async {
    if (!widget.enabled) return;
    if (closeAfterSelection && _savingModel) return;
    _cancelSelectionClose();
    final generation = _selectionGeneration;
    var feedbackElapsed = false;
    var saved = false;
    void closeWhenReady() {
      if (mounted &&
          generation == _selectionGeneration &&
          feedbackElapsed &&
          saved &&
          _menuController.isOpen) {
        // 直接交由 MenuAnchor 原生动画平滑退场，避免双重缩放淡出产生停顿感。
        _menuController.close();
      }
    }

    if (closeAfterSelection) {
      // 无推理档位模型选定后保留短暂勾选反馈，随后由 MenuAnchor 原生平滑收起。
      _selectionCloseTimer = Timer(const Duration(milliseconds: 120), () {
        _selectionCloseTimer = null;
        feedbackElapsed = true;
        closeWhenReady();
      });
      setState(() => _savingModel = true);
    }
    try {
      await save();
      saved = true;
      if (closeAfterSelection) {
        closeWhenReady();
      }
    } catch (_) {
      if (mounted && generation == _selectionGeneration) {
        _cancelSelectionClose();
        if (_savingModel || _feedbackModel != null) {
          setState(() {
            _savingModel = false;
            _feedbackModel = null;
          });
        }
      }
      rethrow;
    }
    if (mounted &&
        generation == _selectionGeneration &&
        !closeAfterSelection &&
        _savingModel) {
      setState(() => _savingModel = false);
    }
  }

  @override
  void didUpdateWidget(covariant SessionRuntimeQuickSelector oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.providerConfigId == widget.providerConfigId) {
      return;
    }
    _modelLoadGeneration += 1;
    _cancelSelectionClose();
    _savingModel = false;
    _feedbackModel = null;
    _menuOpen = false;
    _menuController.close();
    _availableModels = const [];
    _providerCatalog = null;
    _hasLoadedCatalog = false;
    _loading = false;
    _refreshing = false;
    _loadFailed = false;
    _showModels = false;
  }

  String? _normalizeModel(String? value) {
    final normalized = value?.trim();
    return normalized == null || normalized.isEmpty ? null : normalized;
  }

  RuntimeModelOptionModel? _findModel(
    List<RuntimeModelOptionModel> models,
    String? value,
  ) {
    final normalized = _normalizeModel(value);
    if (normalized == null) {
      return null;
    }
    for (final model in models) {
      if (_normalizeModel(model.id) == normalized) {
        return model;
      }
    }
    return null;
  }

  RuntimeModelOptionModel? _activeModel(List<RuntimeModelOptionModel> models) {
    return _findModel(models, widget.selectedModel) ??
        _findModel(models, widget.effectiveModel);
  }

  ButtonStyle _menuItemStyle(double height) {
    return ButtonStyle(
      minimumSize: WidgetStatePropertyAll(Size(0, height)),
      backgroundColor: const WidgetStatePropertyAll(Colors.transparent),
      padding: const WidgetStatePropertyAll(
        EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      ),
      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      visualDensity: VisualDensity.compact,
      shape: WidgetStatePropertyAll(const RoundedRectangleBorder()),
    );
  }

  bool _shouldShowModelsInitially() {
    return widget.showModelSelector &&
        widget.supportsModel &&
        (widget.startWithModels ||
            (widget.openModelsWhenUnset &&
                _normalizeModel(widget.selectedModel) == null));
  }

  Rect? _measureAnchorRectInOverlay() {
    final buttonContext = _anchorButtonKey.currentContext;
    if (buttonContext == null) return null;
    final buttonBox = buttonContext.findRenderObject();
    if (buttonBox is! RenderBox || !buttonBox.hasSize || !buttonBox.attached) {
      return null;
    }
    final overlayState = Overlay.maybeOf(buttonContext, rootOverlay: true);
    final overlayBox = overlayState?.context.findRenderObject();
    if (overlayBox is! RenderBox ||
        !overlayBox.hasSize ||
        !overlayBox.attached) {
      return null;
    }
    final topLeft = buttonBox.localToGlobal(Offset.zero, ancestor: overlayBox);
    return topLeft & buttonBox.size;
  }

  Future<void> _handleAnchorPressed() async {
    if (!widget.enabled || _loading) {
      return;
    }
    if (_contextUsageMenuController.isOpen) {
      _contextUsageMenuController.close();
    }
    if (_menuController.isOpen) {
      _menuController.close();
      return;
    }
    // 已有本地缓存目录时直接展开浮层，不再重复发起拉取请求。
    if (_hasLoadedCatalog && !_loadFailed) {
      setState(() {
        _anchorRectInOverlay = _measureAnchorRectInOverlay();
        _showModels = _shouldShowModelsInitially();
      });
      _menuController.open();
      return;
    }
    await _loadModelsAndOpen();
  }

  Future<void> _loadModelsAndOpen() async {
    if (_loading) {
      return;
    }
    setState(() {
      _anchorRectInOverlay = _measureAnchorRectInOverlay();
      _loading = true;
      _loadFailed = false;
      _showModels = false;
    });
    final generation = ++_modelLoadGeneration;
    // 先展开，慢请求只更新浮层内容，用户提前关闭时不会被响应重新打开。
    if (!_menuController.isOpen) _menuController.open();

    try {
      final shouldLoadModels =
          widget.supportsModel ||
          widget.supportsReasoningEffort ||
          widget.supportsServiceTier;
      final providerCatalogLoader = widget.loadProviderCatalog;
      final providerCatalog = shouldLoadModels && providerCatalogLoader != null
          ? await providerCatalogLoader()
          : null;
      final models = !shouldLoadModels
          ? const <RuntimeModelOptionModel>[]
          : providerCatalogLoader == null
          ? await widget.loadAvailableModels()
          : providerCatalog?.models ?? const <RuntimeModelOptionModel>[];
      if (!mounted || generation != _modelLoadGeneration) {
        return;
      }
      setState(() {
        _availableModels = models;
        _providerCatalog = providerCatalog;
        _hasLoadedCatalog = true;
        _loading = false;
        // 入口先选具体模型，再进入该模型的思考档位；新建页的独立强度入口只开档位。
        _showModels = _shouldShowModelsInitially();
      });
    } catch (_) {
      if (!mounted || generation != _modelLoadGeneration) {
        return;
      }
      setState(() {
        _loading = false;
        _loadFailed = true;
      });
    }
  }

  Future<void> _refreshCatalog() async {
    if (!widget.enabled || _loading || _refreshing) {
      return;
    }
    final generation = _modelLoadGeneration;
    setState(() => _refreshing = true);
    try {
      final refreshLoader =
          widget.onRefreshCatalog ?? widget.loadProviderCatalog;
      final shouldLoadModels =
          widget.supportsModel ||
          widget.supportsReasoningEffort ||
          widget.supportsServiceTier;
      final providerCatalog = shouldLoadModels && refreshLoader != null
          ? await refreshLoader()
          : null;
      final models = !shouldLoadModels
          ? const <RuntimeModelOptionModel>[]
          : refreshLoader == null
          ? await widget.loadAvailableModels()
          : providerCatalog?.models ?? const <RuntimeModelOptionModel>[];
      if (!mounted || generation != _modelLoadGeneration) {
        return;
      }
      setState(() {
        _availableModels = models;
        _providerCatalog = providerCatalog;
        _hasLoadedCatalog = true;
        _loadFailed = false;
        _refreshing = false;
      });
    } catch (_) {
      if (!mounted || generation != _modelLoadGeneration) {
        return;
      }
      setState(() => _refreshing = false);
    }
  }

  Future<void> _selectReasoningEffort(String? reasoningEffort) async {
    final activeModel = _activeModel(_availableModels);
    await _saveWithFeedback(
      () => widget.onSelected(
        SessionRuntimeConfigDraft(
          model: widget.supportsModel
              ? _normalizeModel(widget.selectedModel)
              : null,
          reasoningEffort: widget.supportsReasoningEffort
              ? reasoningEffort
              : null,
          serviceTier: !widget.supportsServiceTier
              ? null
              : activeModel == null
              ? widget.serviceTier
              : normalizeServiceTierForModel(widget.serviceTier, activeModel),
          permissionMode: widget.includePermissionMode
              ? widget.permissionMode
              : null,
        ),
      ),
      closeAfterSelection: false,
    );
  }

  Future<void> _selectServiceTier(String? serviceTier) async {
    await _saveWithFeedback(
      () => widget.onSelected(
        SessionRuntimeConfigDraft(
          model: widget.supportsModel
              ? _normalizeModel(widget.selectedModel)
              : null,
          reasoningEffort: widget.supportsReasoningEffort
              ? widget.reasoningEffort
              : null,
          serviceTier: widget.supportsServiceTier ? serviceTier : null,
          permissionMode: widget.includePermissionMode
              ? widget.permissionMode
              : null,
        ),
      ),
      closeAfterSelection: false,
    );
  }

  Future<void> _selectModel(
    RuntimeModelOptionModel model, {
    required bool closeAfterSelection,
  }) async {
    final activeModel = model;
    await _saveWithFeedback(
      () => widget.onSelected(
        SessionRuntimeConfigDraft(
          model: widget.supportsModel ? model.id : null,
          reasoningEffort: widget.supportsReasoningEffort
              ? normalizeReasoningEffortForModel(
                  widget.reasoningEffort,
                  activeModel,
                )
              : null,
          serviceTier: widget.supportsServiceTier
              ? normalizeServiceTierForModel(widget.serviceTier, activeModel)
              : null,
          permissionMode: widget.includePermissionMode
              ? widget.permissionMode
              : null,
        ),
      ),
      closeAfterSelection: closeAfterSelection,
    );
  }

  List<Widget> _rootMenuChildren() {
    final activeModel = _activeModel(_availableModels);
    final efforts = activeModel == null
        ? const <String>[]
        : reasoningEffortsForModel(activeModel);
    final supportsFast =
        widget.supportsServiceTier &&
        activeModel?.supportedServiceTiers.contains('fast') == true;
    return [
      SessionRuntimeControlPanel(
        showSurface: false,
        modelLabel: compactModelLabel(widget.modelLabel),
        // 只列模型原生档位，未选择时不伪造 low 或 none。
        reasoningEffort: widget.supportsReasoningEffort
            ? widget.reasoningEffort
            : null,
        reasoningOptions: widget.supportsReasoningEffort
            ? [
                for (final effort in efforts)
                  SessionRuntimeReasoningOption(
                    value: effort,
                    label: reasoningEffortLabelForModel(activeModel, effort),
                  ),
              ]
            : const [],
        supportsModel: widget.supportsModel && widget.showModelSelector,
        supportsFast: supportsFast,
        fastEnabled: supportsFast && widget.serviceTier == 'fast',
        enabled: widget.enabled && !_savingModel,
        onModelPressed: widget.supportsModel && widget.showModelSelector
            ? () => setState(() => _showModels = true)
            : null,
        onReasoningChanged: (effort) =>
            unawaited(_selectReasoningEffort(effort)),
        onReasoningReselected: () {},
        onRefresh: () => unawaited(_refreshCatalog()),
        refreshing: _refreshing,
        onFastChanged: (enabled) =>
            unawaited(_selectServiceTier(enabled ? 'fast' : null)),
      ),
    ];
  }

  List<Widget> _modelMenuChildren(double maxHeight) {
    return [
      SessionRuntimeModelPanel(
        showSurface: false,
        models: _availableModels,
        providerLabel: _providerCatalog?.label,
        selectedModel: _feedbackModel ?? _normalizeModel(widget.selectedModel),
        enabled: widget.enabled && !_savingModel,
        maxHeight: maxHeight,
        onRefresh: () => unawaited(_refreshCatalog()),
        refreshing: _refreshing,
        onBack: () {
          if (widget.startWithModels) {
            _menuController.close();
          } else {
            _cancelSelectionClose();
            setState(() {
              _savingModel = false;
              _feedbackModel = null;
              _showModels = false;
            });
          }
        },
        onSelected: (model) {
          final hasReasoning =
              widget.supportsReasoningEffort &&
              reasoningEffortsForModel(model).isNotEmpty;
          if (!widget.enabled || _savingModel) return;
          // 无档位模型保留列表勾选反馈；有档位仍在同一浮层进入下一步。
          setState(() {
            _feedbackModel = model.id;
            if (hasReasoning) _showModels = false;
          });
          unawaited(_selectModel(model, closeAfterSelection: !hasReasoning));
        },
      ),
    ];
  }

  List<Widget> _menuChildren(double maxHeight) {
    if (_loading) {
      return const [
        SizedBox(
          width: 184,
          height: 48,
          child: Center(
            child: SizedBox.square(
              dimension: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
          ),
        ),
      ];
    }
    if (_loadFailed) {
      return [
        MenuItemButton(
          // 重试在原浮层内完成，不触发菜单自动关闭与异步重开之间的竞争。
          closeOnActivate: false,
          style: _menuItemStyle(36),
          onPressed: () => unawaited(_loadModelsAndOpen()),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.refresh_rounded, size: 18),
              const SizedBox(width: 6),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: _menuTextMaxWidth),
                child: Text(
                  context.tr('重新加载模型'),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
        _MenuFadeTail(color: context.appThemeTokens.surface),
      ];
    }
    if (widget.unifiedPanel) {
      final selectedId =
          _feedbackModel ??
          _normalizeModel(widget.selectedModel) ??
          _normalizeModel(_providerCatalog?.defaultModelOption?.id) ??
          _normalizeModel(widget.effectiveModel);
      final activeModel =
          _findModel(_availableModels, selectedId) ??
          _activeModel(_availableModels);
      final efforts = activeModel == null
          ? const <String>[]
          : reasoningEffortsForModel(activeModel);
      final supportsFast =
          widget.supportsServiceTier &&
          activeModel?.supportedServiceTiers.contains('fast') == true;
      return [
        SessionRuntimeUnifiedPanel(
          showSurface: true,
          models: _availableModels,
          selectedModel: selectedId,
          modelLabel: compactModelLabel(widget.modelLabel),
          providerHint: widget.providerHint ?? _providerCatalog?.provider,
          providerLabel: _providerCatalog?.label,
          reasoningEffort: widget.supportsReasoningEffort
              ? widget.reasoningEffort
              : null,
          reasoningOptions: widget.supportsReasoningEffort
              ? [
                  if (widget.allowUnsetReasoning && efforts.isNotEmpty)
                    SessionRuntimeReasoningOption(
                      value: '',
                      label: context.tr('不指定'),
                    ),
                  for (final effort in efforts)
                    SessionRuntimeReasoningOption(
                      value: effort,
                      label: reasoningEffortLabelForModel(activeModel, effort),
                    ),
                ]
              : const [],
          supportsModel: widget.supportsModel && widget.showModelSelector,
          supportsFast: supportsFast,
          fastEnabled: supportsFast && widget.serviceTier == 'fast',
          enabled: widget.enabled && !_savingModel,
          maxHeight: maxHeight,
          onRefresh: () => unawaited(_refreshCatalog()),
          refreshing: _refreshing,
          onModelSelected: (model) {
            if (!widget.enabled || _savingModel) return;
            final modelHasReasoning =
                widget.supportsReasoningEffort &&
                reasoningEffortsForModel(model).isNotEmpty;
            final modelHasFast =
                widget.supportsServiceTier &&
                model.supportedServiceTiers.contains('fast');
            final keepOpen = modelHasReasoning || modelHasFast;
            setState(() {
              _feedbackModel = model.id;
            });
            unawaited(_selectModel(model, closeAfterSelection: !keepOpen));
          },
          onReasoningChanged: (effort) => unawaited(
            _selectReasoningEffort(
              (effort?.isEmpty ?? true) ? null : effort,
            ),
          ),
          onReasoningReselected: () {},
          onFastChanged: (enabled) =>
              unawaited(_selectServiceTier(enabled ? 'fast' : null)),
        ),
      ];
    }
    final showModels = _showModels && widget.supportsModel;
    return [
      SessionRuntimePanelSurface(
        contentPadding: EdgeInsets.zero,
        // 外壳保持同一个表面，切换时仅挂载当前步骤，关闭交由 MenuAnchor 原生动画统一退场。
        child: ClipRRect(
          borderRadius: SessionRuntimePanelSurface.borderRadius,
          child: AnimatedSize(
            key: const ValueKey('session-runtime-stage-size'),
            duration: sessionSelectionMotionDuration(context),
            curve: Curves.easeOutCubic,
            alignment: Alignment.bottomCenter,
            child: SessionSelectionTransition(
              stage: showModels ? 'models' : 'reasoning',
              offset: Offset(showModels ? 10 : -10, 0),
              child: showModels
                  ? _modelMenuChildren(maxHeight).single
                  : _rootMenuChildren().single,
            ),
          ),
        ),
      ),
    ];
  }

  Widget _buildContextUsageButton(BuildContext context, int percentage) {
    final tokens = context.appThemeTokens;
    final label = '${context.tr('上下文已用')} $percentage%';
    return MenuAnchor(
      controller: _contextUsageMenuController,
      useRootOverlay: true,
      alignmentOffset: const Offset(0, -4),
      style: MenuStyle(
        minimumSize: const WidgetStatePropertyAll(Size(0, 0)),
        maximumSize: const WidgetStatePropertyAll(Size(180, 64)),
        backgroundColor: WidgetStatePropertyAll(AppModalStyle.surface(tokens)),
        surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
        shadowColor: WidgetStatePropertyAll(
          tokens.shadow.withValues(alpha: 0.12),
        ),
        elevation: const WidgetStatePropertyAll(2),
        side: const WidgetStatePropertyAll(BorderSide.none),
        padding: const WidgetStatePropertyAll(EdgeInsets.zero),
        shape: WidgetStatePropertyAll(AppModalStyle.shape(tokens, menu: true)),
        alignment: AlignmentDirectional.topStart,
      ),
      menuChildren: [
        Padding(
          key: const ValueKey('context-window-usage-popover'),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          child: Text(
            label,
            maxLines: 1,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textSecondary,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
      ],
      builder: (context, controller, child) {
        return Tooltip(
          message: context.tr('查看上下文用量'),
          child: Semantics(
            button: true,
            label: label,
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                key: const ValueKey('context-window-usage-button'),
                onTap: () {
                  if (_menuController.isOpen) {
                    _menuController.close();
                  }
                  if (controller.isOpen) {
                    controller.close();
                  } else {
                    controller.open();
                  }
                },
                borderRadius: BorderRadius.circular(8),
                child: SizedBox(
                  width: 28,
                  height: 36,
                  child: Center(
                    child: ContextWindowUsageIndicator(percentage: percentage),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final modelLabel = compactModelLabel(widget.modelLabel);
    final hasReasoning =
        widget.supportsReasoningEffort &&
        (widget.reasoningEffort?.trim().isNotEmpty ?? false);
    final fastEnabled =
        widget.supportsServiceTier && widget.serviceTier == 'fast';
    final visibleModelLabel = widget.supportsModel && widget.showModelSelector
        ? modelLabel
        : null;
    final fallbackLabel =
        visibleModelLabel == null && !fastEnabled && !hasReasoning
        ? context.tr('选择推理强度')
        : null;
    final contextPercentage = widget.showContextUsage
        ? contextWindowUsagePercent(
            usedTokens: widget.contextUsedTokens,
            contextWindowTokens: widget.contextWindowTokens,
          )
        : null;
    final modelSelector = SessionRuntimePanelViewport(
      builder: (menuContext) {
        final media = MediaQuery.of(menuContext);
        final effectiveInset = widget.unifiedPanel
            ? (widget.menuHorizontalInset > 0
                  ? widget.menuHorizontalInset
                  : _unifiedDefaultInset)
            : widget.menuHorizontalInset;
        final targetMaxWidth = widget.unifiedPanel
            ? math.min(widget.menuMaxWidth, _unifiedCardMaxWidth)
            : widget.menuMaxWidth;
        // 一体化面板收窄为精致悬浮卡片；键盘变化会重新计算高度和锚点位置。
        final menuWidth = math.max(
          0.0,
          math.min(
            targetMaxWidth + 2 * effectiveInset,
            media.size.width - media.padding.horizontal,
          ),
        );
        final menuMaxHeight = math.min(
          widget.unifiedPanel ? _unifiedMenuMaxHeight : _menuMaxHeight,
          math.max(
            0.0,
            media.size.height -
                media.padding.vertical -
                media.viewInsets.bottom -
                64,
          ),
        );
        // MenuAnchor 的 reservedPadding 只限制尺寸，不限制贴边定位。
        // 将悬浮间距放在透明菜单内部，确保背景表面在触边重定位后仍有屏幕边缘安全留白与完整阴影。
        final menuPadding = EdgeInsets.symmetric(
          horizontal: effectiveInset,
          vertical: widget.unifiedPanel
              ? 10
              : (effectiveInset > 0 ? 8 : 0),
        );
        if (widget.unifiedPanel && _menuOpen) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted || !_menuOpen) return;
            final nextRect = _measureAnchorRectInOverlay();
            if (nextRect != null &&
                (_anchorRectInOverlay == null ||
                    (nextRect.left - _anchorRectInOverlay!.left).abs() > 0.5 ||
                    (nextRect.right - _anchorRectInOverlay!.right).abs() >
                        0.5)) {
              setState(() => _anchorRectInOverlay = nextRect);
            }
          });
        }
        final anchorRect = _anchorRectInOverlay;
        final textDirection = Directionality.of(menuContext);
        double horizontalOffset = -menuWidth;
        if (widget.unifiedPanel && anchorRect != null) {
          final allowedLeft = media.padding.left;
          final allowedRight = media.size.width - media.padding.right;
          final maxMenuLeft = math.max(allowedLeft, allowedRight - menuWidth);
          // 会话与新建页右侧还隔着上下文圆环和权限按钮，向右吸附至视口右侧安全线避免弹窗悬在屏幕中间。
          final desiredMenuLeft = switch ((
            widget.alignMenuToStart,
            textDirection,
          )) {
            (true, TextDirection.ltr) => (anchorRect.left - effectiveInset)
                .clamp(allowedLeft, maxMenuLeft),
            (false, TextDirection.ltr) => (math.min(
                      allowedRight,
                      anchorRect.right + _unifiedTrailingSnapAllowance,
                    ) -
                    menuWidth)
                .clamp(allowedLeft, maxMenuLeft),
            (true, TextDirection.rtl) => (math.min(
                      allowedRight,
                      anchorRect.right + effectiveInset,
                    ) -
                    menuWidth)
                .clamp(allowedLeft, maxMenuLeft),
            (false, TextDirection.rtl) => math
                .max(
                  allowedLeft,
                  anchorRect.left - _unifiedTrailingSnapAllowance,
                )
                .clamp(allowedLeft, maxMenuLeft),
          };
          horizontalOffset = textDirection == TextDirection.rtl
              ? anchorRect.left - menuWidth - desiredMenuLeft
              : desiredMenuLeft - anchorRect.right;
        }
        return MenuAnchor(
          key: ValueKey(widget.providerConfigId),
          controller: _menuController,
          useRootOverlay: true,
          clipBehavior: widget.unifiedPanel ? Clip.none : Clip.hardEdge,
          animated:
              sessionSelectionMotionDuration(menuContext) != Duration.zero,
          onOpen: () {
            if (mounted && !_menuOpen) setState(() => _menuOpen = true);
          },
          onAnimationStatusChanged: (status) {
            if (status == AnimationStatus.reverse) {
              // 动画结束才触发 onClose，取消旧保存回调和翻转箭头必须在退出开始时完成。
              _cancelSelectionClose();
              if (mounted && _menuOpen) setState(() => _menuOpen = false);
            }
          },
          crossAxisUnconstrained: false,
          alignmentOffset: Offset(horizontalOffset, 4),
          reservedPadding: const EdgeInsets.symmetric(vertical: 8),
          style: MenuStyle(
            minimumSize: WidgetStatePropertyAll(Size(menuWidth, 0)),
            maximumSize: WidgetStatePropertyAll(Size(menuWidth, menuMaxHeight)),
            backgroundColor: const WidgetStatePropertyAll(Colors.transparent),
            surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
            shadowColor: const WidgetStatePropertyAll(Colors.transparent),
            elevation: const WidgetStatePropertyAll(0),
            side: const WidgetStatePropertyAll(BorderSide.none),
            padding: WidgetStatePropertyAll(menuPadding),
            shape: const WidgetStatePropertyAll(
              RoundedRectangleBorder(
                borderRadius: SessionRuntimePanelSurface.borderRadius,
              ),
            ),
            alignment: AlignmentDirectional.bottomEnd,
          ),
          onClose: () {
            _cancelSelectionClose();
            _feedbackModel = null;
            _savingModel = false;
            _showModels = false;
            if (mounted && _menuOpen) setState(() => _menuOpen = false);
          },
          menuChildren: _menuChildren(
            math.max(0, menuMaxHeight - menuPadding.vertical),
          ),
          builder: (context, controller, child) {
            final arrowDuration = sessionSelectionMotionDuration(context);
            final isDark = Theme.of(context).brightness == Brightness.dark;
            final isUltra =
                widget.reasoningEffort?.trim().toLowerCase() == 'ultra';
            final effortBadgeColor = isUltra
                ? (isDark ? const Color(0xFFC084FC) : const Color(0xFF9333EA))
                : (isDark ? const Color(0xFF8B9DFF) : const Color(0xFF4F46E5));
            final brandKey = widget.unifiedPanel
                ? ProviderIcon.resolveProviderKey(
                    provider:
                        widget.providerHint ?? _providerCatalog?.provider ?? '',
                    modelLabel:
                        '${widget.selectedModel ?? ''} ${widget.effectiveModel} $modelLabel',
                  )
                : '';
            return Tooltip(
              message: context.tr('选择模型、速度和推理强度'),
              child: TextButton(
                key: _anchorButtonKey,
                onPressed: widget.enabled && !_loading
                    ? () => unawaited(_handleAnchorPressed())
                    : null,
                style: TextButton.styleFrom(
                  minimumSize: Size(0, widget.minAnchorHeight),
                  padding: const EdgeInsetsDirectional.fromSTEB(10, 4, 8, 4),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: _anchorMaxWidth),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      if (widget.unifiedPanel && visibleModelLabel != null) ...[
                        ProviderBrandMark(
                          key: const ValueKey(
                            'session-runtime-anchor-brand-icon',
                          ),
                          brandKey: brandKey,
                          size: 15,
                          selected: true,
                        ),
                        const SizedBox(width: 6),
                      ],
                      if (visibleModelLabel != null || fallbackLabel != null)
                        Flexible(
                          child: Text(
                            visibleModelLabel ?? fallbackLabel!,
                            maxLines: 1,
                            softWrap: false,
                            overflow: TextOverflow.ellipsis,
                            textAlign: TextAlign.right,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(
                                  color: widget.unifiedPanel
                                      ? tokens.textPrimary
                                      : tokens.accent,
                                  fontWeight: widget.unifiedPanel
                                      ? FontWeight.w700
                                      : FontWeight.w800,
                                ),
                          ),
                        ),
                      if (widget.unifiedPanel && hasReasoning) ...[
                        if (visibleModelLabel != null) const SizedBox(width: 5),
                        Text(
                          AppText.reasoningEffortToken(widget.reasoningEffort),
                          key: const ValueKey(
                            'session-runtime-anchor-reasoning-badge',
                          ),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: effortBadgeColor,
                                fontWeight: FontWeight.w700,
                              ),
                        ),
                      ],
                      if (fastEnabled) ...[
                        if (visibleModelLabel != null ||
                            (widget.unifiedPanel && hasReasoning))
                          const SizedBox(width: 4),
                        Icon(
                          Icons.bolt_rounded,
                          key: const ValueKey(
                            'session-runtime-anchor-fast-icon',
                          ),
                          size: 14,
                          color: tokens.accent,
                        ),
                      ],
                      if (!widget.unifiedPanel && hasReasoning) ...[
                        if (visibleModelLabel != null || fastEnabled)
                          const SizedBox(width: 5),
                        SessionReasoningEffortIcon(
                          key: const ValueKey(
                            'session-runtime-anchor-reasoning-icon',
                          ),
                          effort: widget.reasoningEffort,
                        ),
                      ],
                      const SizedBox(width: 3),
                      // 只移动箭头绘制位置，保留模型文字和按钮总宽度的既有布局。
                      Transform.translate(
                        offset: const Offset(4, 0),
                        child: SizedBox.square(
                          key: _indicatorKey,
                          dimension: 18,
                          child: Center(
                            child: AnimatedRotation(
                              turns: _menuOpen ? 0.5 : 0,
                              duration: arrowDuration,
                              curve: AppMotion.stateCurve,
                              child: Icon(
                                Icons.keyboard_arrow_down_rounded,
                                size: 18,
                                color: widget.unifiedPanel
                                    ? tokens.textSecondary
                                    : null,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
    if (contextPercentage == null) {
      return modelSelector;
    }
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: _anchorMaxWidth + 28),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(child: modelSelector),
          _buildContextUsageButton(context, contextPercentage),
        ],
      ),
    );
  }
}

class _MenuFadeTail extends StatelessWidget {
  const _MenuFadeTail({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 28,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [color, color.withValues(alpha: 0)],
          ),
        ),
      ),
    );
  }
}
