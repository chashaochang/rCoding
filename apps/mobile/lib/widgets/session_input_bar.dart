import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/session_attachment.dart';
import '../models/workspace_file_reference.dart';
import '../services/local_storage_service.dart';
import '../theme/app_motion.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_composer_theme.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';
import 'session_input_mode_aura.dart';
import 'running_mascot_indicator.dart';

class SessionInputBar extends StatefulWidget {
  const SessionInputBar({
    super.key,
    required this.controller,
    required this.enabled,
    required this.submitting,
    this.canInterrupt = false,
    this.interrupting = false,
    this.statusText,
    this.elapsedText,
    this.elapsedClock,
    this.elapsedTextAt,
    this.runtimeConfigControl,
    this.permissionControl,
    this.fastModeActive = false,
    this.ultraModeActive = false,
    this.showWorkingIndicator = false,
    this.mascotState,
    required this.actionLabel,
    required this.onSubmit,
    this.onInterrupt,
    this.pendingAttachments = const [],
    this.pickingAttachment = false,
    this.onOpenAddMenu,
    this.onRemoveAttachment,
    this.pendingWorkspaceFileRefs = const [],
    this.onRemoveWorkspaceFileRef,
    this.storageService,
  });

  final TextEditingController controller;
  final bool enabled;
  final bool submitting;
  final bool canInterrupt;
  final bool interrupting;
  final String? statusText;
  final String? elapsedText;

  /// 运行计时由时钟驱动时只重建状态行，避免每秒重建整个输入栏和会话页。
  final ValueListenable<DateTime>? elapsedClock;
  final String? Function(DateTime now)? elapsedTextAt;
  final Widget? runtimeConfigControl;
  final Widget? permissionControl;
  final bool fastModeActive;
  final bool ultraModeActive;
  final bool showWorkingIndicator;
  final SessionMascotState? mascotState;
  final String actionLabel;
  final VoidCallback onSubmit;
  final VoidCallback? onInterrupt;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final bool pickingAttachment;
  final VoidCallback? onOpenAddMenu;
  final ValueChanged<int>? onRemoveAttachment;
  final List<WorkspaceFileReferenceModel> pendingWorkspaceFileRefs;
  final ValueChanged<int>? onRemoveWorkspaceFileRef;
  final LocalStorageService? storageService;

  @override
  State<SessionInputBar> createState() => _SessionInputBarState();
}

class _SessionInputBarState extends State<SessionInputBar> {
  final FocusNode _inputFocusNode = FocusNode();
  late final LocalStorageService _storageService;
  late final ValueNotifier<bool> _hasTextNotifier;
  List<String> _customQuickPrompts = const [];
  List<String> _hiddenDefaultQuickPrompts = const [];
  double? _cachedSingleLineHeight;
  bool? _cachedCompact;
  TextScaler? _cachedTextScaler;
  TextStyle? _cachedMeasureStyle;

  @override
  void initState() {
    super.initState();
    _storageService = widget.storageService ?? LocalStorageService();
    _hasTextNotifier = ValueNotifier<bool>(
      widget.controller.text.trim().isNotEmpty,
    );
    widget.controller.addListener(_handleControllerTextChanged);
    _loadQuickPrompts();
  }

  @override
  void didUpdateWidget(covariant SessionInputBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_handleControllerTextChanged);
      widget.controller.addListener(_handleControllerTextChanged);
      _hasTextNotifier.value = widget.controller.text.trim().isNotEmpty;
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(_handleControllerTextChanged);
    _hasTextNotifier.dispose();
    _inputFocusNode.dispose();
    super.dispose();
  }

  void _handleControllerTextChanged() {
    // 仅在“空 / 非空”状态真正切换时才通知订阅者，避免每次按键都重建快捷指令条。
    final hasText = widget.controller.text.trim().isNotEmpty;
    if (_hasTextNotifier.value != hasText) {
      _hasTextNotifier.value = hasText;
    }
  }

  double _resolveSingleLineHeight(
    BuildContext context, {
    required bool compact,
  }) {
    final theme = Theme.of(context);
    final measureStyle = theme.useMaterial3
        ? theme.textTheme.bodyLarge
        : theme.textTheme.titleMedium;
    final textScaler = MediaQuery.textScalerOf(context);
    if (_cachedSingleLineHeight != null &&
        _cachedCompact == compact &&
        _cachedTextScaler == textScaler &&
        _cachedMeasureStyle == measureStyle) {
      return _cachedSingleLineHeight!;
    }
    // 只测量一个固定字形，按单行实际字体高度确定胶囊半径；结果按尺寸/字号参数缓存。
    final linePainter = TextPainter(
      text: TextSpan(text: '国', style: measureStyle),
      textDirection: Directionality.of(context),
      textScaler: textScaler,
      maxLines: 1,
    )..layout();
    final height = math.max(
      compact ? 50.0 : 54.0,
      // 输入装饰上下各有 1dp 布局余量，圆弧也要包含这部分。
      linePainter.height + (compact ? 18 : 26),
    );
    linePainter.dispose();
    _cachedSingleLineHeight = height;
    _cachedCompact = compact;
    _cachedTextScaler = textScaler;
    _cachedMeasureStyle = measureStyle;
    return height;
  }

  void _dismissKeyboard() {
    _inputFocusNode.unfocus();
  }

  List<String> get _quickPrompts =>
      _storageService.normalizeSessionQuickPrompts([
        ..._storageService.visibleDefaultSessionQuickPrompts(
          _hiddenDefaultQuickPrompts,
        ),
        ..._customQuickPrompts,
      ]);

  Future<void> _loadQuickPrompts() async {
    try {
      final customPrompts = await _storageService
          .loadCustomSessionQuickPrompts();
      final hiddenDefaultPrompts = await _storageService
          .loadHiddenDefaultSessionQuickPrompts();
      if (mounted) {
        setState(() {
          _customQuickPrompts = customPrompts;
          _hiddenDefaultQuickPrompts = hiddenDefaultPrompts;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _customQuickPrompts = const [];
          _hiddenDefaultQuickPrompts = const [];
        });
      }
    }
  }

  void _applyQuickPrompt(String prompt) {
    if (!widget.enabled || widget.submitting) {
      return;
    }
    widget.controller.text = prompt;
    widget.controller.selection = TextSelection.collapsed(
      offset: widget.controller.text.length,
    );
    _inputFocusNode.requestFocus();
  }

  Future<void> _openQuickPromptManager() async {
    final result = await showAppModalBottomSheet<_QuickPromptManagerResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) {
        return _QuickPromptManagerSheet(
          initialCustomPrompts: _customQuickPrompts,
          initialHiddenDefaultPrompts: _hiddenDefaultQuickPrompts,
          storageService: _storageService,
        );
      },
    );
    if (result == null) {
      return;
    }
    await _storageService.saveCustomSessionQuickPrompts(result.customPrompts);
    await _storageService.saveHiddenDefaultSessionQuickPrompts(
      result.hiddenDefaultPrompts,
    );
    if (mounted) {
      setState(() {
        _customQuickPrompts = _storageService.normalizeSessionQuickPrompts(
          result.customPrompts,
        );
        _hiddenDefaultQuickPrompts = _storageService
            .normalizeSessionQuickPrompts(result.hiddenDefaultPrompts);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final composerTheme = Theme.of(context).extension<AppComposerTheme>();
    final controller = widget.controller;
    final enabled = widget.enabled;
    final submitting = widget.submitting;
    final canInterrupt = widget.canInterrupt;
    final interrupting = widget.interrupting;
    final statusText = widget.statusText;
    final elapsedText = widget.elapsedText;
    final runtimeConfigControl = widget.runtimeConfigControl;
    final permissionControl = widget.permissionControl;
    final showWorkingIndicator = widget.showWorkingIndicator;
    final mascotState = widget.mascotState;
    final actionLabel = widget.actionLabel;
    final onSubmit = widget.onSubmit;
    final pendingAttachments = widget.pendingAttachments;
    final pickingAttachment = widget.pickingAttachment;
    final onOpenAddMenu = widget.onOpenAddMenu;
    final onRemoveAttachment = widget.onRemoveAttachment;
    final pendingWorkspaceFileRefs = widget.pendingWorkspaceFileRefs;
    final onRemoveWorkspaceFileRef = widget.onRemoveWorkspaceFileRef;
    final quickPrompts = _quickPrompts;
    final effectiveMascotState =
        mascotState ??
        (showWorkingIndicator ? SessionMascotState.working : null);
    final compact = MediaQuery.sizeOf(context).width <= 380;
    final singleLineHeight = _resolveSingleLineHeight(
      context,
      compact: compact,
    );
    final composerRadius = BorderRadius.circular(
      singleLineHeight / 2 + (compact ? 3 : 4),
    );
    // 扣掉上下边框后，按钮正好占满单行内高，使右侧留白与上下留白一致。
    final actionSize = singleLineHeight - 2;
    final metricText = elapsedText?.trim() ?? '';
    // 底部渐隐遮罩置于最外层直铺到物理底边，完整托住 Android / iOS 手势横条避免出现断层色带。
    final bottomSafe = AppSystemUi.bottomSafeInset(context);
    return Container(
      key: const ValueKey('session-input-bottom-fade'),
      padding: EdgeInsets.only(bottom: bottomSafe),
      decoration: AppFloatingStyle.edgeFade(tokens, fromBottom: true),
      child: SafeArea(
        top: false,
        bottom: false,
        minimum: const EdgeInsets.fromLTRB(
          AppLayoutTokens.spaceLg,
          AppLayoutTokens.spaceSm,
          AppLayoutTokens.spaceLg,
          AppLayoutTokens.spaceSm,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ValueListenableBuilder<bool>(
              valueListenable: _hasTextNotifier,
              builder: (context, hasText, _) {
                // 已挂载附件或文件引用时收起快捷指令条，避免底部叠加四层压缩阅读区。
                final hasPendingItems =
                    pendingAttachments.isNotEmpty ||
                    pendingWorkspaceFileRefs.isNotEmpty;
                final visible =
                    quickPrompts.isNotEmpty && !hasText && !hasPendingItems;
                return _quickPromptSizeTransition(
                  context,
                  child: visible
                      ? RepaintBoundary(
                          key: const ValueKey('session-quick-prompt-visible'),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Container(
                                key: const ValueKey(
                                  'session-quick-prompt-strip',
                                ),
                                width: double.infinity,
                                height: AppFloatingStyle.controlHeight,
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 2,
                                  vertical: 2,
                                ),
                                decoration: BoxDecoration(
                                  color: Colors.transparent,
                                  borderRadius: AppLayoutTokens.controlRadius,
                                ),
                                child: Row(
                                  children: [
                                    Expanded(
                                      child: ListView.separated(
                                        scrollDirection: Axis.horizontal,
                                        itemCount: quickPrompts.length,
                                        separatorBuilder: (_, _) =>
                                            const SizedBox(width: 8),
                                        itemBuilder: (context, index) {
                                          final prompt = quickPrompts[index];
                                          final displayPrompt =
                                              AppText.localizeDefaultQuickPrompt(
                                                prompt,
                                              );
                                          return _QuickPromptChip(
                                            prompt: displayPrompt,
                                            enabled: enabled && !submitting,
                                            onTap: () => _applyQuickPrompt(
                                              displayPrompt,
                                            ),
                                          );
                                        },
                                      ),
                                    ),
                                    const SizedBox(width: 3),
                                    IconButton(
                                      tooltip: context.tr('管理常用指令'),
                                      onPressed: _openQuickPromptManager,
                                      constraints:
                                          const BoxConstraints.tightFor(
                                            width: 44,
                                            height: 44,
                                          ),
                                      padding: EdgeInsets.zero,
                                      visualDensity: VisualDensity.standard,
                                      style: ButtonStyle(
                                        foregroundColor:
                                            WidgetStateProperty.resolveWith(
                                              (states) =>
                                                  states.contains(
                                                    WidgetState.disabled,
                                                  )
                                                  ? tokens.textMuted.withValues(
                                                      alpha: 0.42,
                                                    )
                                                  : tokens.textSecondary,
                                            ),
                                        overlayColor: WidgetStatePropertyAll(
                                          tokens.surfaceSoft.withValues(
                                            alpha: 0.72,
                                          ),
                                        ),
                                        shape: WidgetStatePropertyAll(
                                          RoundedRectangleBorder(
                                            borderRadius: BorderRadius.circular(
                                              999,
                                            ),
                                          ),
                                        ),
                                      ),
                                      icon: const Icon(
                                        Icons.tune_rounded,
                                        size: 18,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: AppLayoutTokens.spaceXs),
                            ],
                          ),
                        )
                      : const SizedBox.shrink(
                          key: ValueKey('session-quick-prompt-hidden'),
                        ),
                );
              },
            ),
            Container(
              key: const ValueKey('session-input-status-strip'),
              width: double.infinity,
              margin: const EdgeInsets.only(bottom: AppLayoutTokens.spaceSm),
              padding: const EdgeInsets.fromLTRB(2, 1, 0, 1),
              decoration: BoxDecoration(
                color: Colors.transparent,
                borderRadius: AppLayoutTokens.controlRadius,
              ),
              child: _InputStatusLine(
                statusText: statusText,
                metricText: metricText,
                elapsedClock: widget.elapsedClock,
                elapsedTextAt: widget.elapsedTextAt,
                mascotState: effectiveMascotState ?? SessionMascotState.idle,
                compact: compact,
                trailing: permissionControl == null
                    ? runtimeConfigControl
                    : Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (runtimeConfigControl != null) ...[
                            Flexible(child: runtimeConfigControl),
                          ],
                          permissionControl,
                        ],
                      ),
              ),
            ),
            // 仅在 FocusNode 变化时局部重绘外框装饰与收起键盘按钮，避免整棵输入栏重建。
            ListenableBuilder(
              listenable: _inputFocusNode,
              builder: (context, child) {
                final animatedSurface = AnimatedContainer(
                  key: const ValueKey('session-input-surface'),
                  duration: AppMotion.resolve(context, AppMotion.fast),
                  curve: AppMotion.stateCurve,
                  padding: EdgeInsets.all(compact ? 3 : 4),
                  decoration: AppFloatingStyle.surface(
                    tokens,
                    radius: composerRadius,
                    focused: _inputFocusNode.hasFocus,
                    reserveFocusBorder: true,
                  ),
                  child: child,
                );
                if (!widget.fastModeActive && !widget.ultraModeActive) {
                  return animatedSurface;
                }
                return Stack(
                  children: [
                    animatedSurface,
                    Positioned.fill(
                      child: SessionInputModeAura(
                        fastEnabled: widget.fastModeActive,
                        ultraEnabled: widget.ultraModeActive,
                        borderRadius: composerRadius,
                      ),
                    ),
                  ],
                );
              },
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (pendingWorkspaceFileRefs.isNotEmpty ||
                      pendingAttachments.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(10, 8, 10, 2),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (
                            var index = 0;
                            index < pendingWorkspaceFileRefs.length;
                            index += 1
                          )
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: _PendingWorkspaceFileReferenceChip(
                                file: pendingWorkspaceFileRefs[index],
                                enabled: enabled && !submitting,
                                onRemove: onRemoveWorkspaceFileRef == null
                                    ? null
                                    : () => onRemoveWorkspaceFileRef(index),
                              ),
                            ),
                          for (
                            var index = 0;
                            index < pendingAttachments.length;
                            index += 1
                          )
                            Padding(
                              padding: EdgeInsets.only(
                                bottom: index == pendingAttachments.length - 1
                                    ? 0
                                    : 8,
                              ),
                              child: _PendingAttachmentChip(
                                attachment: pendingAttachments[index],
                                enabled: enabled && !submitting,
                                onRemove: onRemoveAttachment == null
                                    ? null
                                    : () => onRemoveAttachment(index),
                              ),
                            ),
                        ],
                      ),
                    ),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      IconButton(
                        tooltip: context.tr('添加'),
                        onPressed: enabled && !submitting && !pickingAttachment
                            ? onOpenAddMenu
                            : null,
                        constraints: BoxConstraints.tightFor(
                          width: compact ? 36 : 38,
                          height: compact ? 38 : 42,
                        ),
                        padding: EdgeInsets.zero,
                        visualDensity: compact
                            ? VisualDensity.compact
                            : VisualDensity.standard,
                        icon: Icon(
                          pickingAttachment
                              ? Icons.more_horiz
                              : Icons.add_rounded,
                        ),
                      ),
                      Expanded(
                        child: TextField(
                          key: const ValueKey('session-composer-text-field'),
                          controller: controller,
                          focusNode: _inputFocusNode,
                          enabled: enabled && !submitting,
                          minLines: 1,
                          maxLines: compact ? 3 : 4,
                          keyboardType: TextInputType.multiline,
                          textInputAction: TextInputAction.newline,
                          onTapOutside: (_) => _dismissKeyboard(),
                          decoration: InputDecoration(
                            hintText: context.tr('描述你的需求…'),
                            hintMaxLines: 1,
                            hintStyle: TextStyle(
                              color: composerTheme == null
                                  ? tokens.textMuted.withValues(alpha: 0.68)
                                  : tokens.textMuted,
                            ),
                            border: InputBorder.none,
                            // 外层已提供焦点边框，避免叠加普通表单的主题边框。
                            focusedBorder: composerTheme == null
                                ? null
                                : InputBorder.none,
                            fillColor: composerTheme == null
                                ? null
                                : Colors.transparent,
                            contentPadding: EdgeInsets.fromLTRB(
                              0,
                              compact ? 8 : 12,
                              compact ? 2 : 4,
                              compact ? 8 : 12,
                            ),
                          ),
                        ),
                      ),
                      ListenableBuilder(
                        listenable: _inputFocusNode,
                        builder: (context, _) {
                          if (!_inputFocusNode.hasFocus) {
                            return const SizedBox.shrink();
                          }
                          return SizedBox(
                            width: compact ? 32 : 36,
                            height: compact ? 40 : 44,
                            child: IconButton(
                              tooltip: context.tr('收起键盘'),
                              onPressed: _dismissKeyboard,
                              constraints: BoxConstraints.tightFor(
                                width: compact ? 32 : 36,
                                height: compact ? 40 : 44,
                              ),
                              padding: EdgeInsets.zero,
                              visualDensity: VisualDensity.compact,
                              icon: const Icon(
                                Icons.keyboard_hide_rounded,
                                size: 20,
                              ),
                            ),
                          );
                        },
                      ),
                      ValueListenableBuilder<bool>(
                        valueListenable: _hasTextNotifier,
                        builder: (context, hasInput, _) {
                          final busy = submitting || interrupting;
                          final canSubmit = enabled && hasInput;
                          final showInterrupt = canInterrupt && !canSubmit;
                          final onPressed = busy
                              ? null
                              : showInterrupt
                              ? widget.onInterrupt
                              : canSubmit
                              ? onSubmit
                              : null;
                          final actionColor = showInterrupt
                              ? Theme.of(context).colorScheme.error
                              : tokens.primary;
                          final tooltip = interrupting
                              ? context.tr('正在等待当前轮终止')
                              : showInterrupt
                              ? context.tr('中断当前轮')
                              : actionLabel;

                          return Tooltip(
                            message: tooltip,
                            child: SizedBox(
                              width: actionSize,
                              height: actionSize,
                              child: FilledButton(
                                onPressed: onPressed,
                                style: FilledButton.styleFrom(
                                  backgroundColor: actionColor,
                                  foregroundColor: tokens.onDarkAction,
                                  disabledBackgroundColor: actionColor
                                      .withValues(alpha: 0.36),
                                  disabledForegroundColor: tokens.onDarkAction
                                      .withValues(alpha: 0.72),
                                  padding: EdgeInsets.zero,
                                  minimumSize: Size.square(actionSize),
                                  tapTargetSize:
                                      MaterialTapTargetSize.shrinkWrap,
                                  shape: const CircleBorder(),
                                ),
                                child: AnimatedSwitcher(
                                  duration: AppMotion.resolve(
                                    context,
                                    AppMotion.fast,
                                  ),
                                  switchInCurve: AppMotion.enterCurve,
                                  switchOutCurve: AppMotion.exitCurve,
                                  transitionBuilder: (child, animation) =>
                                      ScaleTransition(
                                        scale: animation,
                                        child: FadeTransition(
                                          opacity: animation,
                                          child: child,
                                        ),
                                      ),
                                  child: Icon(
                                    busy
                                        ? Icons.more_horiz
                                        : showInterrupt
                                        ? Icons.stop_rounded
                                        : Icons.arrow_upward_rounded,
                                    key: ValueKey(
                                      busy
                                          ? 'session-action-busy'
                                          : showInterrupt
                                          ? 'session-action-stop'
                                          : 'session-action-send',
                                    ),
                                    size: compact ? 22 : 24,
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

Widget _quickPromptSizeTransition(
  BuildContext context, {
  required Widget child,
}) {
  // 减少动画时直接适配窗口宽度，避免零时长动画在布局中再次请求布局。
  if (AppMotion.disabled(context)) return child;
  // 使用更轻快的 fast 时长并裁剪溢出，缩短底部栏高度插值对会话视口的影响窗口。
  return ClipRect(
    child: AnimatedSize(
      duration: AppMotion.fast,
      curve: AppMotion.stateCurve,
      alignment: Alignment.topCenter,
      child: child,
    ),
  );
}

class _InputStatusLine extends StatelessWidget {
  const _InputStatusLine({
    required this.statusText,
    required this.metricText,
    required this.mascotState,
    required this.compact,
    this.trailing,
    this.elapsedClock,
    this.elapsedTextAt,
  });

  final String? statusText;
  final String metricText;
  final ValueListenable<DateTime>? elapsedClock;
  final String? Function(DateTime now)? elapsedTextAt;
  final SessionMascotState mascotState;
  final bool compact;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Row(
      children: [
        SessionMascotIndicator(
          state: mascotState,
          size: compact ? 20 : 22,
          compact: true,
          showBadge: true,
        ),
        SizedBox(width: compact ? 4 : 9),
        Flexible(
          flex: 0,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: compact ? 72 : 78),
            child: Text(
              statusText ?? context.tr('空闲中'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.accent,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
        ),
        SizedBox(width: compact ? 4 : 10),
        Expanded(child: _buildMetricRow(context, tokens)),
      ],
    );
  }

  Widget _buildMetricRow(BuildContext context, AppThemeTokens tokens) {
    final clock = elapsedClock;
    final textAt = elapsedTextAt;
    if (clock == null || textAt == null) {
      return _metricRow(context, tokens, metricText);
    }
    return ValueListenableBuilder<DateTime>(
      valueListenable: clock,
      builder: (context, now, _) =>
          _metricRow(context, tokens, textAt(now)?.trim() ?? ''),
    );
  }

  Widget _metricRow(
    BuildContext context,
    AppThemeTokens tokens,
    String metricText,
  ) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.end,
      children: [
        if (metricText.isNotEmpty)
          Text(
            metricText,
            maxLines: 1,
            softWrap: false,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.right,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.accent,
              fontWeight: FontWeight.w700,
            ),
          ),
        if (metricText.isNotEmpty && trailing != null)
          SizedBox(width: compact ? 3 : 4),
        if (trailing != null) Flexible(fit: FlexFit.loose, child: trailing!),
      ],
    );
  }
}

class _QuickPromptChip extends StatelessWidget {
  const _QuickPromptChip({
    required this.prompt,
    required this.enabled,
    required this.onTap,
  });

  final String prompt;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Semantics(
      button: true,
      enabled: enabled,
      child: Material(
        key: ValueKey('session-quick-prompt-chip-$prompt'),
        color: tokens.surface.withValues(alpha: 0.94),
        borderRadius: BorderRadius.circular(999),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: enabled ? onTap : null,
          borderRadius: BorderRadius.circular(999),
          overlayColor: WidgetStatePropertyAll(
            tokens.surfaceSoft.withValues(alpha: 0.72),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 180),
            child: SizedBox(
              height: AppLayoutTokens.minimumTouchTarget,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10),
                // widthFactor 让短话术按内容收缩，长话术仍受 180px 上限保护。
                child: Align(
                  widthFactor: 1,
                  alignment: Alignment.center,
                  child: Text(
                    prompt,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: enabled ? tokens.textSecondary : tokens.textMuted,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _QuickPromptManagerResult {
  const _QuickPromptManagerResult({
    required this.customPrompts,
    required this.hiddenDefaultPrompts,
  });

  final List<String> customPrompts;
  final List<String> hiddenDefaultPrompts;
}

class _QuickPromptManagerSheet extends StatefulWidget {
  const _QuickPromptManagerSheet({
    required this.initialCustomPrompts,
    required this.initialHiddenDefaultPrompts,
    required this.storageService,
  });

  final List<String> initialCustomPrompts;
  final List<String> initialHiddenDefaultPrompts;
  final LocalStorageService storageService;

  @override
  State<_QuickPromptManagerSheet> createState() =>
      _QuickPromptManagerSheetState();
}

class _QuickPromptManagerSheetState extends State<_QuickPromptManagerSheet> {
  late List<String> _customPrompts;
  late List<String> _hiddenDefaultPrompts;
  final TextEditingController _controller = TextEditingController();
  int? _editingIndex;
  String? _error;

  @override
  void initState() {
    super.initState();
    _customPrompts = widget.storageService.normalizeSessionQuickPrompts(
      widget.initialCustomPrompts,
    );
    _hiddenDefaultPrompts = widget.storageService.normalizeSessionQuickPrompts(
      widget.initialHiddenDefaultPrompts,
    );
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  String? _normalizedDraft() {
    final normalized = widget.storageService.normalizeSessionQuickPrompts([
      _controller.text,
    ]);
    return normalized.isEmpty ? null : normalized.first;
  }

  List<String> get _visibleDefaultPrompts => widget.storageService
      .visibleDefaultSessionQuickPrompts(_hiddenDefaultPrompts);

  void _saveDraft() {
    final prompt = _normalizedDraft();
    if (prompt == null) {
      setState(() {
        _error = context.tr('请输入常用指令');
      });
      return;
    }

    final editingIndex = _editingIndex;
    if (_visibleDefaultPrompts.contains(prompt)) {
      setState(() {
        _error = context.tr('常用指令已存在');
      });
      return;
    }
    final duplicateIndex = _customPrompts.indexOf(prompt);
    if (duplicateIndex >= 0 && duplicateIndex != editingIndex) {
      setState(() {
        _error = context.tr('常用指令已存在');
      });
      return;
    }
    if (editingIndex == null &&
        _customPrompts.length >= LocalStorageService.maxSessionQuickPrompts) {
      setState(() {
        _error = context.tr('常用指令最多 12 条');
      });
      return;
    }

    setState(() {
      if (editingIndex == null) {
        _customPrompts = [..._customPrompts, prompt];
      } else {
        _customPrompts = [
          for (var index = 0; index < _customPrompts.length; index += 1)
            index == editingIndex ? prompt : _customPrompts[index],
        ];
      }
      _controller.clear();
      _editingIndex = null;
      _error = null;
    });
  }

  void _editPrompt(int index) {
    setState(() {
      _editingIndex = index;
      _controller.text = _customPrompts[index];
      _controller.selection = TextSelection.collapsed(
        offset: _controller.text.length,
      );
      _error = null;
    });
  }

  void _deletePrompt(int index) {
    setState(() {
      _customPrompts = [
        for (var i = 0; i < _customPrompts.length; i += 1)
          if (i != index) _customPrompts[i],
      ];
      if (_editingIndex == index) {
        _editingIndex = null;
        _controller.clear();
      }
      _error = null;
    });
  }

  void _deleteDefaultPrompt(String prompt) {
    if (!LocalStorageService.defaultSessionQuickPrompts.contains(prompt)) {
      return;
    }
    setState(() {
      // 系统预设不写入自定义列表，删除只记录当前设备的隐藏偏好。
      _hiddenDefaultPrompts = widget.storageService
          .normalizeSessionQuickPrompts([..._hiddenDefaultPrompts, prompt]);
      _error = null;
    });
  }

  void _movePrompt(int index, int offset) {
    final target = index + offset;
    if (target < 0 || target >= _customPrompts.length) {
      return;
    }
    setState(() {
      final next = [..._customPrompts];
      final item = next.removeAt(index);
      next.insert(target, item);
      _customPrompts = next;
      _editingIndex = null;
      _controller.clear();
      _error = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final bottomInset = MediaQuery.viewInsetsOf(context).bottom;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + bottomInset),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  context.tr('常用指令'),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              IconButton(
                tooltip: context.tr('关闭'),
                onPressed: () => Navigator.of(context).pop(),
                icon: const Icon(Icons.close_rounded),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final prompt in _visibleDefaultPrompts)
                InputChip(
                  label: Text(AppText.localizeDefaultQuickPrompt(prompt)),
                  visualDensity: VisualDensity.compact,
                  onDeleted: () => _deleteDefaultPrompt(prompt),
                  deleteIcon: const Icon(Icons.close_rounded, size: 16),
                ),
              if (_visibleDefaultPrompts.isEmpty)
                Text(
                  context.tr('系统预设已全部隐藏'),
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
                ),
            ],
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _controller,
            maxLength: LocalStorageService.maxSessionQuickPromptLength,
            decoration: InputDecoration(
              labelText: context.tr('自定义指令'),
              errorText: _error,
              suffixIcon: IconButton(
                tooltip: _editingIndex == null
                    ? context.tr('新增')
                    : context.tr('保存'),
                onPressed: _saveDraft,
                icon: Icon(
                  _editingIndex == null
                      ? Icons.add_rounded
                      : Icons.check_rounded,
                ),
              ),
            ),
            textInputAction: TextInputAction.done,
            onSubmitted: (_) => _saveDraft(),
          ),
          const SizedBox(height: 8),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 300),
            child: _customPrompts.isEmpty
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    child: Text(
                      context.tr('暂无自定义指令'),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                      ),
                    ),
                  )
                : ListView.separated(
                    shrinkWrap: true,
                    itemCount: _customPrompts.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 8),
                    itemBuilder: (context, index) {
                      final prompt = _customPrompts[index];
                      return Material(
                        color: tokens.surfaceSoft,
                        borderRadius: AppSettingsStyle.controlRadius,
                        child: ListTile(
                          shape: const RoundedRectangleBorder(
                            borderRadius: AppSettingsStyle.controlRadius,
                          ),
                          title: Text(
                            prompt,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          trailing: Wrap(
                            spacing: 2,
                            children: [
                              IconButton(
                                tooltip: context.tr('上移'),
                                onPressed: index == 0
                                    ? null
                                    : () => _movePrompt(index, -1),
                                icon: const Icon(Icons.arrow_upward_rounded),
                              ),
                              IconButton(
                                tooltip: context.tr('下移'),
                                onPressed: index == _customPrompts.length - 1
                                    ? null
                                    : () => _movePrompt(index, 1),
                                icon: const Icon(Icons.arrow_downward_rounded),
                              ),
                              IconButton(
                                tooltip: context.tr('编辑'),
                                onPressed: () => _editPrompt(index),
                                icon: const Icon(Icons.edit_rounded),
                              ),
                              IconButton(
                                tooltip: context.tr('删除'),
                                onPressed: () => _deletePrompt(index),
                                icon: const Icon(Icons.delete_outline_rounded),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: () => Navigator.of(context).pop(
                _QuickPromptManagerResult(
                  customPrompts: _customPrompts,
                  hiddenDefaultPrompts: _hiddenDefaultPrompts,
                ),
              ),
              child: Text(context.tr('完成')),
            ),
          ),
        ],
      ),
    );
  }
}

class _PendingWorkspaceFileReferenceChip extends StatelessWidget {
  const _PendingWorkspaceFileReferenceChip({
    required this.file,
    required this.enabled,
    required this.onRemove,
  });

  final WorkspaceFileReferenceModel file;
  final bool enabled;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(10, 8, 4, 8),
      decoration: BoxDecoration(
        color: tokens.accentSoft,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: tokens.accent.withValues(alpha: 0.1)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.alternate_email_rounded, size: 18, color: tokens.accent),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '${file.path} · ${file.readableSize}',
              maxLines: 3,
              softWrap: true,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
                fontWeight: FontWeight.w700,
                height: 1.25,
              ),
            ),
          ),
          IconButton(
            tooltip: context.tr('移除引用'),
            visualDensity: VisualDensity.compact,
            onPressed: enabled ? onRemove : null,
            icon: const Icon(Icons.close_rounded, size: 18),
          ),
        ],
      ),
    );
  }
}

class _PendingAttachmentChip extends StatelessWidget {
  const _PendingAttachmentChip({
    required this.attachment,
    required this.enabled,
    required this.onRemove,
  });

  final PendingSessionAttachmentModel attachment;
  final bool enabled;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(10, 8, 4, 8),
      decoration: BoxDecoration(
        color: tokens.accentSoft,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: tokens.accent.withValues(alpha: 0.1)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            Icons.insert_drive_file_outlined,
            size: 18,
            color: colorScheme.primary,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '${attachment.name} · ${attachment.readableSize}',
              maxLines: 3,
              softWrap: true,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
                fontWeight: FontWeight.w700,
                height: 1.25,
              ),
            ),
          ),
          IconButton(
            tooltip: context.tr('移除附件'),
            visualDensity: VisualDensity.compact,
            onPressed: enabled ? onRemove : null,
            icon: const Icon(Icons.close_rounded, size: 18),
          ),
        ],
      ),
    );
  }
}
