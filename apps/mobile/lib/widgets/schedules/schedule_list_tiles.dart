import 'package:flutter/material.dart';
import '../../models/scheduled_task.dart';
import '../../models/scheduled_run.dart';
import '../../theme/app_theme_tokens.dart';
import '../settings_surface.dart';
import 'schedule_layout.dart';
import 'schedule_ui.dart';

class ScheduleTaskTile extends StatelessWidget {
  const ScheduleTaskTile({super.key, required this.task, required this.onTap});
  final ScheduledTask task;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => _ScheduleTile(
    onTap: onTap,
    title: task.name,
    children: [
      if (task.status == 'active') ...[
        Text(
          scheduleLocalized(
            '下次 ${scheduleTime(task.nextRunAt)}',
            'Next ${scheduleTime(task.nextRunAt)}',
          ),
          style: ScheduleType.body(context),
        ),
        const SizedBox(height: 6),
      ],
      Text(scheduleRule(task.trigger), style: ScheduleType.meta(context)),
      const SizedBox(height: 10),
      Wrap(
        spacing: 12,
        runSpacing: 4,
        children: [
          ScheduleStatus(task.status),
          if (task.lastRunStatus != null)
            Text(
              scheduleLocalized(
                '最近${scheduleStatus(task.lastRunStatus)}',
                'Last: ${scheduleStatus(task.lastRunStatus)}',
              ),
              style: ScheduleType.meta(context),
            ),
        ],
      ),
    ],
  );
}

class ScheduleRunTile extends StatelessWidget {
  const ScheduleRunTile({
    super.key,
    required this.run,
    required this.onTap,
    this.nested = false,
  });
  final ScheduledRun run;
  final VoidCallback onTap;
  final bool nested;
  @override
  Widget build(BuildContext context) => _ScheduleTile(
    onTap: onTap,
    nested: nested,
    title: nested ? scheduleTime(run.plannedAt) : run.scheduleName,
    children: [
      ScheduleStatus(run.status),
      if (run.summary.isNotEmpty) ...[
        const SizedBox(height: 8),
        Text(
          run.summary,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: ScheduleType.secondary(context),
        ),
      ],
      if (!nested) ...[
        const SizedBox(height: 8),
        Text(scheduleTime(run.plannedAt), style: ScheduleType.meta(context)),
      ],
    ],
  );
}

class _ScheduleTile extends StatelessWidget {
  const _ScheduleTile({
    required this.onTap,
    required this.title,
    required this.children,
    this.nested = false,
  });
  final VoidCallback onTap;
  final String title;
  final List<Widget> children;
  final bool nested;
  @override
  Widget build(BuildContext context) {
    final content = InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Padding(
        padding: nested
            ? const EdgeInsets.symmetric(vertical: 12)
            : const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: nested
                        ? ScheduleType.section(context)
                        : ScheduleType.item(context),
                  ),
                ),
                const SizedBox(width: 12),
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Icon(
                    Icons.chevron_right_rounded,
                    size: 20,
                    color: context.appThemeTokens.textMuted,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            ...children,
          ],
        ),
      ),
    );
    return Padding(
      padding: EdgeInsets.only(bottom: nested ? 4 : 12),
      child: nested
          ? content
          : SettingsSurface(padding: EdgeInsets.zero, child: content),
    );
  }
}
