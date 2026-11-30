import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/session_plan_snapshot.dart';
import '../../theme/app_theme_tokens.dart';
import '../session_floating_panel_chrome.dart';

/// 对话流内联执行计划卡片：与顶部浮窗共享快照模型，但作为轮次过程之外的独立卡片长期保留。
class SessionPlanCard extends StatefulWidget {
  const SessionPlanCard({super.key, required this.snapshot});

  final SessionPlanSnapshotModel snapshot;

  @override
  State<SessionPlanCard> createState() => _SessionPlanCardState();
}

class _SessionPlanCardState extends State<SessionPlanCard> {
  late bool _expanded = !widget.snapshot.isCompleted;
  bool _userToggled = false;

  @override
  void didUpdateWidget(covariant SessionPlanCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_userToggled &&
        oldWidget.snapshot.isCompleted != widget.snapshot.isCompleted) {
      _expanded = !widget.snapshot.isCompleted;
    }
  }

  @override
  Widget build(BuildContext context) {
    final snapshot = widget.snapshot;
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final total = snapshot.totalCount;
    final completed = snapshot.completedCount;
    final ratio = total > 0 ? (completed / total).clamp(0.0, 1.0) : 0.0;
    final accentColor = snapshot.isCompleted ? tokens.success : tokens.primary;
    final summaryText = snapshot.isCompleted
        ? (snapshot.explanation ?? context.tr('已完成'))
        : (snapshot.activeStep?.step ?? snapshot.explanation ?? '');

    return Container(
      key: ValueKey('session-plan-card-${snapshot.canonicalKey}'),
      margin: const EdgeInsets.symmetric(vertical: 6),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: tokens.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Material(
            color: Colors.transparent,
            child: InkWell(
              key: ValueKey('session-plan-card-toggle-${snapshot.canonicalKey}'),
              onTap: () => setState(() {
                _userToggled = true;
                _expanded = !_expanded;
              }),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 10,
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.checklist_rounded,
                      size: 17,
                      color: accentColor,
                    ),
                    const SizedBox(width: 8),
                    Text(
                      context.tr('执行计划'),
                      style: textTheme.labelLarge?.copyWith(
                        color: tokens.textPrimary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    if (summaryText.isNotEmpty) ...[
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          summaryText,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: textTheme.bodySmall?.copyWith(
                            color: tokens.textSecondary,
                          ),
                        ),
                      ),
                    ] else
                      const Spacer(),
                    const SizedBox(width: 8),
                    Text(
                      '$completed / $total',
                      style: textTheme.labelSmall?.copyWith(
                        color: tokens.textSecondary,
                        fontWeight: FontWeight.w700,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    const SizedBox(width: 4),
                    AnimatedRotation(
                      turns: _expanded ? 0.5 : 0,
                      duration: const Duration(milliseconds: 160),
                      child: Icon(
                        Icons.keyboard_arrow_down_rounded,
                        size: 18,
                        color: tokens.textSecondary,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          SizedBox(
            height: 3,
            child: LinearProgressIndicator(
              value: ratio,
              backgroundColor: tokens.border,
              valueColor: AlwaysStoppedAnimation<Color>(accentColor),
            ),
          ),
          if (_expanded)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 11),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (snapshot.explanation != null &&
                      snapshot.explanation!.isNotEmpty) ...[
                    Text(
                      snapshot.explanation!,
                      style: textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                        height: 1.35,
                      ),
                    ),
                    const SizedBox(height: 8),
                  ],
                  for (var index = 0; index < snapshot.steps.length; index++)
                    Padding(
                      padding: EdgeInsets.only(top: index == 0 ? 0 : 6),
                      child: _InlinePlanStepRow(step: snapshot.steps[index]),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _InlinePlanStepRow extends StatelessWidget {
  const _InlinePlanStepRow({required this.step});

  final SessionPlanStepModel step;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final status = step.isCompleted
        ? SessionPixelStatus.completed
        : step.isInProgress
        ? SessionPixelStatus.running
        : SessionPixelStatus.pending;

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SessionPixelStatusIcon(status: status, size: 18),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            step.step,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: step.isCompleted
                  ? tokens.textSecondary
                  : tokens.textPrimary,
              fontWeight: step.isInProgress ? FontWeight.w700 : FontWeight.w500,
              decoration: step.isCompleted ? TextDecoration.lineThrough : null,
              height: 1.35,
            ),
          ),
        ),
      ],
    );
  }
}
