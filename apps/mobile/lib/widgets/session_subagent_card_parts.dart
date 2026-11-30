import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/session_subagent_snapshot.dart';
import '../theme/app_theme_tokens.dart';
import 'session_console_pixel_status.dart';
import 'session_agent_action_icon.dart';

/// 目录与关系卡使用相同状态语义，像素动画遵循系统减少动态效果设置。
class SessionSubagentStatusLabel extends StatelessWidget {
  const SessionSubagentStatusLabel({super.key, required this.agent});

  final SessionSubagentModel agent;

  @override
  Widget build(BuildContext context) {
    final label = agent.isFailed
        ? '失败'
        : agent.isInterrupted
        ? '已中断'
        : agent.isCompleted
        ? '已完成'
        : agent.isWaitingApproval
        ? '等待授权'
        : agent.isRunning
        ? '进行中'
        : '等待中';
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (!agent.isCompleted) ...[
          SessionConsolePixelStatusIndicator(
            status: agent.status,
            seed: agent.id,
            size: 16,
          ),
          const SizedBox(width: 5),
        ],
        Flexible(
          child: Text(
            context.tr(label),
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: context.appThemeTokens.textSecondary,
            ),
          ),
        ),
      ],
    );
  }
}

class SessionSubagentToolMetrics extends StatelessWidget {
  const SessionSubagentToolMetrics({super.key, required this.agent});

  final SessionSubagentModel agent;

  @override
  Widget build(BuildContext context) {
    final count = agent.toolCallCount;
    final lastTool = agent.lastToolActivityAt?.toLocal();
    // 缺失不等于零；普通更新时间不代表实际工具活动。
    if (count == null && lastTool == null) return const SizedBox.shrink();
    String two(int value) => value.toString().padLeft(2, '0');
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Wrap(
        spacing: 12,
        runSpacing: 4,
        children: [
          if (count != null)
            Text(
              '${context.tr('工具调用')} $count',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          if (lastTool != null)
            Text(
              '${context.tr('最近工具活动')} '
              '${two(lastTool.month)}-${two(lastTool.day)} '
              '${two(lastTool.hour)}:${two(lastTool.minute)}',
              style: Theme.of(context).textTheme.bodySmall,
            ),
        ],
      ),
    );
  }
}

class SessionSubagentActionButton extends StatelessWidget {
  const SessionSubagentActionButton({
    super.key,
    required this.tooltip,
    this.icon,
    this.pixelIcon,
    required this.onPressed,
    this.destructive = false,
  }) : assert((icon == null) != (pixelIcon == null));

  final String tooltip;
  final IconData? icon;
  final SessionAgentActionIconKind? pixelIcon;
  final VoidCallback? onPressed;
  final bool destructive;

  @override
  Widget build(BuildContext context) {
    final error = Theme.of(context).colorScheme.error;
    return IconButton(
      tooltip: context.tr(tooltip),
      onPressed: onPressed,
      icon: pixelIcon != null
          ? Semantics(
              label: context.tr(tooltip),
              child: SessionAgentActionIcon(kind: pixelIcon!),
            )
          : Icon(icon, size: 20, semanticLabel: context.tr(tooltip)),
      color: destructive ? error : context.appThemeTokens.textMuted,
      disabledColor: destructive ? error.withValues(alpha: 0.45) : null,
      constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
      style: IconButton.styleFrom(
        minimumSize: const Size(44, 44),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(5)),
        tapTargetSize: MaterialTapTargetSize.padded,
        visualDensity: VisualDensity.standard,
      ),
    );
  }
}

String sessionSubagentExcerpt(String value, int limit) {
  // 按字符截断，避免拆开 emoji 或组合字符；仅取上限所需内容。
  final characters = value.trim().characters.take(limit + 1);
  return characters.length <= limit
      ? characters.toString()
      : '${characters.take(limit)}…';
}

String? sessionSubagentSummary(SessionSubagentModel agent) => [
  if (agent.isFailed) agent.error,
  if (agent.isCompleted) agent.result,
  agent.activitySummary,
  agent.error,
  agent.result,
  agent.summary,
].whereType<String>().where((value) => value.trim().isNotEmpty).firstOrNull;
