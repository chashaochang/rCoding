import 'package:flutter/material.dart';

import '../models/session_subagent_snapshot.dart';
import '../theme/app_theme_tokens.dart';
import 'session_floating_panel_chrome.dart';
import 'session_subagent_card_parts.dart';

/// 折叠只隐藏详情，保留最多三个子任务；不绘制完整卡片或探测停止能力。
class SessionSubagentCollapsedSummary extends StatelessWidget {
  const SessionSubagentCollapsedSummary({super.key, required this.agents});

  final List<SessionSubagentModel> agents;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final agent in agents.take(3))
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SessionPixelSeedAvatar(
                seed: '${agent.id}:${agent.name}',
                size: 24,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      sessionSubagentExcerpt(
                        agent.task?.trim().isNotEmpty == true
                            ? agent.task!
                            : agent.name,
                        120,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: context.appThemeTokens.textPrimary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    SessionSubagentStatusLabel(agent: agent),
                  ],
                ),
              ),
            ],
          ),
        ),
    ],
  );
}
