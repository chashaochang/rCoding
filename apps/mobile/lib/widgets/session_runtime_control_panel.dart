import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'session_runtime_panel_surface.dart';
import 'session_runtime_reasoning_slider.dart';

export 'session_runtime_reasoning_slider.dart'
    show SessionRuntimeReasoningOption;

/// 会话输入区的模型与推理强度快捷面板。
class SessionRuntimeControlPanel extends StatefulWidget {
  const SessionRuntimeControlPanel({
    super.key,
    required this.modelLabel,
    required this.reasoningEffort,
    required this.reasoningOptions,
    required this.supportsModel,
    required this.supportsFast,
    required this.fastEnabled,
    required this.enabled,
    this.onModelPressed,
    required this.onReasoningChanged,
    this.onReasoningReselected,
    this.showSurface = true,
    this.onRefresh,
    this.refreshing = false,
    required this.onFastChanged,
  });

  static const Color standardAccent = Color(0xFF3B6DF6);
  static const Color ultraAccent = Color(0xFF7C4DFF);

  final String modelLabel;
  final String? reasoningEffort;
  final List<SessionRuntimeReasoningOption> reasoningOptions;
  final bool supportsModel;
  final bool supportsFast;
  final bool fastEnabled;
  final bool enabled;
  final VoidCallback? onModelPressed;
  final ValueChanged<String?> onReasoningChanged;
  final VoidCallback? onReasoningReselected;
  final bool showSurface;
  final VoidCallback? onRefresh;
  final bool refreshing;
  final ValueChanged<bool> onFastChanged;

  @override
  State<SessionRuntimeControlPanel> createState() =>
      _SessionRuntimeControlPanelState();
}

class _SessionRuntimeControlPanelState
    extends State<SessionRuntimeControlPanel> {
  late String? _reasoningEffort = _normalizedEffort(widget.reasoningEffort);
  late bool _fastEnabled = widget.supportsFast && widget.fastEnabled;
  int? _previewReasoningIndex;

  bool _sameReasoningOptions(
    List<SessionRuntimeReasoningOption> previous,
    List<SessionRuntimeReasoningOption> next,
  ) {
    if (identical(previous, next)) return true;
    if (previous.length != next.length) return false;
    for (var index = 0; index < previous.length; index += 1) {
      if (previous[index].value != next[index].value ||
          previous[index].label != next[index].label) {
        return false;
      }
    }
    return true;
  }

  // 保留目录不再支持的旧值，允许用户显式清空；无匹配档位仍不显示滑块。
  String? _normalizedEffort(String? effort) {
    final normalized = effort?.trim();
    return normalized == null || normalized.isEmpty ? null : normalized;
  }

  SessionRuntimeReasoningOption? get _selectedOption {
    final previewIndex = _previewReasoningIndex;
    if (previewIndex != null && previewIndex < widget.reasoningOptions.length) {
      return widget.reasoningOptions[previewIndex];
    }
    for (final option in widget.reasoningOptions) {
      if (option.value == _reasoningEffort) return option;
    }
    return null;
  }

  @override
  void didUpdateWidget(covariant SessionRuntimeControlPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    final becameEnabled = !oldWidget.enabled && widget.enabled;
    final optionsChanged = !_sameReasoningOptions(
      oldWidget.reasoningOptions,
      widget.reasoningOptions,
    );
    // 提交期间父级会禁用并重建控件；内容相同的新 List 不能覆盖本地乐观选择。
    if (oldWidget.reasoningEffort != widget.reasoningEffort ||
        optionsChanged ||
        becameEnabled) {
      _reasoningEffort = _normalizedEffort(widget.reasoningEffort);
      _previewReasoningIndex = null;
    }
    if (oldWidget.fastEnabled != widget.fastEnabled ||
        oldWidget.supportsFast != widget.supportsFast ||
        becameEnabled) {
      _fastEnabled = widget.supportsFast && widget.fastEnabled;
    }
  }

  void _selectReasoning(String? effort) {
    if (!widget.enabled) return;
    final changed = effort != _reasoningEffort;
    setState(() {
      _previewReasoningIndex = null;
      _reasoningEffort = effort;
    });
    if (!changed) {
      // 已选档位也表示完成选择；允许浮层收起，但不重复保存配置。
      widget.onReasoningReselected?.call();
      return;
    }
    widget.onReasoningChanged(effort);
  }

  void _previewReasoning(int? index) {
    if (!widget.enabled || index == _previewReasoningIndex) return;
    setState(() => _previewReasoningIndex = index);
  }

  void _toggleFast() {
    if (!widget.enabled || !widget.supportsFast) return;
    final next = !_fastEnabled;
    setState(() => _fastEnabled = next);
    widget.onFastChanged(next);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final selectedOption = _selectedOption;
    final hasReasoning = widget.reasoningOptions.isNotEmpty;
    final isUltra = selectedOption?.value == 'ultra';
    final activeColor = isUltra
        ? SessionRuntimeControlPanel.ultraAccent
        : SessionRuntimeControlPanel.standardAccent;
    final effortLabel = !hasReasoning
        ? context.tr('模型')
        : selectedOption?.label ?? context.tr('选择推理强度');
    final textTheme = Theme.of(context).textTheme;
    final textScaler = MediaQuery.textScalerOf(context);
    // 大字体下容纳标题和模型入口的两行文字，避免入口被固定高度裁掉。
    final summaryHeight = math.max(
      52.0,
      textScaler.scale(textTheme.titleSmall!.fontSize!) *
              (textTheme.titleSmall!.height ?? 1.4) +
          2 +
          math.max(
            26.0,
            textScaler.scale(textTheme.bodySmall!.fontSize!) *
                    (textTheme.bodySmall!.height ?? 1.4) +
                2,
          ) +
          4,
    );

    return SizedBox(
      key: const ValueKey('session-runtime-control-panel'),
      width: double.infinity,
      child: SessionRuntimePanelSurface(
        decorate: widget.showSurface,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              height: summaryHeight,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Align(
                    alignment: Alignment.centerLeft,
                    child: _FastToggle(
                      selected: _fastEnabled,
                      enabled: widget.enabled && widget.supportsFast,
                      onTap: _toggleFast,
                    ),
                  ),
                  Align(
                    alignment: Alignment.centerRight,
                    child: _RefreshButton(
                      enabled: widget.enabled && widget.onRefresh != null,
                      refreshing: widget.refreshing,
                      onTap: widget.onRefresh,
                    ),
                  ),
                  Align(
                    alignment: Alignment.center,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 52),
                      child: Column(
                        key: const ValueKey('session-runtime-summary'),
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          AnimatedDefaultTextStyle(
                            duration: AppMotion.resolve(
                              context,
                              AppMotion.standard,
                            ),
                            curve: AppMotion.stateCurve,
                            style: Theme.of(context).textTheme.titleSmall!
                                .copyWith(
                                  color: hasReasoning
                                      ? activeColor
                                      : tokens.textPrimary,
                                  fontWeight: FontWeight.w800,
                                ),
                            child: Text(
                              effortLabel,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              textAlign: TextAlign.center,
                            ),
                          ),
                          const SizedBox(height: 2),
                          _ModelButton(
                            label: widget.modelLabel,
                            enabled:
                                widget.enabled &&
                                widget.supportsModel &&
                                widget.onModelPressed != null,
                            onPressed: widget.onModelPressed,
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
            if (hasReasoning) ...[
              const SizedBox(height: 4),
              SessionRuntimeReasoningSlider(
                options: widget.reasoningOptions,
                selectedEffort: _reasoningEffort,
                activeColor: activeColor,
                fastEnabled: _fastEnabled,
                enabled: widget.enabled,
                onPreviewIndex: _previewReasoning,
                onChanged: _selectReasoning,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _RefreshButton extends StatelessWidget {
  const _RefreshButton({
    required this.enabled,
    required this.refreshing,
    required this.onTap,
  });

  final bool enabled;
  final bool refreshing;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return IconButton(
      key: const ValueKey('session-runtime-refresh-button'),
      tooltip: context.tr('刷新模型列表'),
      onPressed: enabled && !refreshing ? onTap : null,
      style: IconButton.styleFrom(
        minimumSize: const Size(38, 38),
        padding: EdgeInsets.zero,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      ),
      icon: refreshing
          ? SizedBox.square(
              dimension: 15,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: tokens.textSecondary,
              ),
            )
          : Icon(
              Icons.refresh_rounded,
              size: 18,
              color: enabled ? tokens.textSecondary : tokens.textMuted,
            ),
    );
  }
}

class _FastToggle extends StatelessWidget {
  const _FastToggle({
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final color = selected
        ? SessionRuntimeControlPanel.standardAccent
        : tokens.textMuted.withValues(alpha: enabled ? 0.82 : 0.42);
    return Tooltip(
      message: context.tr('快速'),
      child: Semantics(
        button: true,
        enabled: enabled,
        toggled: selected,
        label: context.tr('快速'),
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            key: const ValueKey('session-runtime-fast-toggle'),
            onTap: enabled ? onTap : null,
            borderRadius: BorderRadius.circular(12),
            child: SizedBox(
              width: 40,
              height: 40,
              child: Icon(Icons.bolt_rounded, size: 22, color: color),
            ),
          ),
        ),
      ),
    );
  }
}

class _ModelButton extends StatelessWidget {
  const _ModelButton({
    required this.label,
    required this.enabled,
    required this.onPressed,
  });

  final String label;
  final bool enabled;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final text = Text(
      label,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      textAlign: TextAlign.center,
      style: Theme.of(context).textTheme.bodySmall?.copyWith(
        color: tokens.textSecondary,
        fontWeight: FontWeight.w700,
      ),
    );
    if (!enabled) {
      return ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 210),
        child: text,
      );
    }
    return TextButton(
      key: const ValueKey('session-runtime-model-button'),
      onPressed: onPressed,
      style: TextButton.styleFrom(
        minimumSize: const Size(0, 26),
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        visualDensity: VisualDensity.compact,
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 210),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(child: text),
            const SizedBox(width: 2),
            Icon(
              Icons.chevron_right_rounded,
              size: 17,
              color: tokens.textMuted,
            ),
          ],
        ),
      ),
    );
  }
}
