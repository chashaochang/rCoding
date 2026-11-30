import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/session_plan_snapshot.dart';
import '../theme/app_theme_tokens.dart';
import 'session_floating_panel_chrome.dart';

class SessionPlanFloatingPanel extends StatefulWidget {
  const SessionPlanFloatingPanel({
    super.key,
    required this.snapshot,
    required this.collapsed,
    required this.onToggleCollapsed,
  });

  final SessionPlanSnapshotModel snapshot;
  final bool collapsed;
  final VoidCallback onToggleCollapsed;

  @override
  State<SessionPlanFloatingPanel> createState() =>
      _SessionPlanFloatingPanelState();
}

class _SessionPlanFloatingPanelState extends State<SessionPlanFloatingPanel> {
  @override
  Widget build(BuildContext context) {
    final activeStep = widget.snapshot.activeStep;
    final fallbackStep =
        activeStep ??
        const SessionPlanStepModel(
          step: '',
          status: SessionPlanStepModel.pending,
        );
    final visibleSteps = widget.collapsed
        ? [fallbackStep]
        : widget.snapshot.steps;
    final activeIndex = widget.snapshot.steps.indexOf(fallbackStep);
    final currentStep = activeIndex < 0 ? 1 : activeIndex + 1;
    final progressText = '$currentStep/${widget.snapshot.totalCount}';
    final maxPanelWidth = MediaQuery.sizeOf(
      context,
    ).width.clamp(160.0, double.infinity).toDouble();
    final panelWidth = _estimatePanelWidth(
      context,
      visibleSteps,
      maxPanelWidth,
    );
    final label = widget.collapsed ? context.tr('展开计划') : context.tr('收起计划');

    return Tooltip(
      message: label,
      child: Semantics(
        button: true,
        label: label,
        child: SessionFloatingPanelFrame(
          key: const ValueKey('session-plan-floating-panel-toggle'),
          width: panelWidth,
          onTap: widget.onToggleCollapsed,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (var index = 0; index < visibleSteps.length; index += 1)
                  Padding(
                    padding: EdgeInsets.only(top: index == 0 ? 0 : 5),
                    child: _PlanStepRow(
                      step: visibleSteps[index],
                      trailing: index == 0
                          ? _PlanProgressToggle(
                              progressText: progressText,
                              collapsed: widget.collapsed,
                            )
                          : null,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  double _estimatePanelWidth(
    BuildContext context,
    List<SessionPlanStepModel> visibleSteps,
    double maxPanelWidth,
  ) {
    final textStyle = Theme.of(context).textTheme.bodySmall;
    final textDirection = Directionality.of(context);
    final textScaler = MediaQuery.textScalerOf(context);
    var textWidth = 0.0;
    for (final step in visibleSteps) {
      final painter = TextPainter(
        text: TextSpan(text: step.step, style: textStyle),
        textDirection: textDirection,
        textScaler: textScaler,
        maxLines: 1,
      )..layout();
      textWidth = math.max(textWidth, painter.width);
    }

    const horizontalPadding = 16.0;
    const iconAndGap = 26.0;
    const toggleWidth = 54.0;
    final preferredWidth =
        horizontalPadding + iconAndGap + textWidth + toggleWidth;
    return preferredWidth.clamp(160.0, maxPanelWidth).toDouble();
  }
}

class _PlanStepIcon extends StatelessWidget {
  const _PlanStepIcon({required this.step});

  final SessionPlanStepModel step;

  @override
  Widget build(BuildContext context) {
    return SessionPixelStatusIcon(status: _status, size: 20);
  }

  SessionPixelStatus get _status => step.isCompleted
      ? SessionPixelStatus.completed
      : step.isInProgress
      ? SessionPixelStatus.running
      : SessionPixelStatus.pending;
}

class _PlanProgressToggle extends StatelessWidget {
  const _PlanProgressToggle({
    required this.progressText,
    required this.collapsed,
  });

  final String progressText;
  final bool collapsed;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final icon = collapsed
        ? Icons.keyboard_arrow_down_rounded
        : Icons.keyboard_arrow_up_rounded;

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          progressText,
          key: const ValueKey('session-plan-progress'),
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: tokens.textSecondary,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(width: 2),
        SizedBox.square(
          dimension: 22,
          child: Center(
            child: Icon(icon, size: 18, color: tokens.textSecondary),
          ),
        ),
      ],
    );
  }
}

class _PlanStepRow extends StatelessWidget {
  const _PlanStepRow({required this.step, this.trailing});

  final SessionPlanStepModel step;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final trailing = this.trailing;

    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        _PlanStepIcon(step: step),
        const SizedBox(width: 7),
        Expanded(
          child: Text(
            step.step,
            softWrap: true,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textPrimary,
              fontWeight: step.isInProgress ? FontWeight.w700 : FontWeight.w500,
              height: 1.18,
            ),
          ),
        ),
        ?trailing,
      ],
    );
  }
}
