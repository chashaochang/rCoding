import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../models/importable_thread.dart';
import '../models/session_import_job.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import 'app_toast.dart';
import 'workspace_path_text.dart';

class ImportableThreadGroup extends StatelessWidget {
  const ImportableThreadGroup({
    super.key,
    required this.group,
    required this.expanded,
    required this.onExpansionChanged,
    required this.onImport,
    this.importingThread,
    this.importJob,
  });

  final ImportableThreadGroupModel group;
  final bool expanded;
  final ValueChanged<bool> onExpansionChanged;
  final ValueChanged<ImportableThreadModel> onImport;
  final ImportableThreadModel? importingThread;
  final SessionImportJobModel? importJob;

  Future<void> _copyPath(BuildContext context) async {
    if (group.workspacePath.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: group.workspacePath));
    if (context.mounted) AppToast.showSuccess(context, context.tr('路径已复制'));
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final text = Theme.of(context).textTheme;
    return ListTileTheme(
      data: ListTileTheme.of(context).copyWith(minVerticalPadding: 0),
      child: ExpansionTile(
        initiallyExpanded: expanded,
        enabled: importingThread == null,
        onExpansionChanged: onExpansionChanged,
        minTileHeight: 48,
        dense: true,
        tilePadding: const EdgeInsets.symmetric(horizontal: 12),
        childrenPadding: EdgeInsets.zero,
        backgroundColor: Colors.transparent,
        collapsedBackgroundColor: Colors.transparent,
        shape: const RoundedRectangleBorder(
          borderRadius: AppSettingsStyle.controlRadius,
        ),
        collapsedShape: const RoundedRectangleBorder(
          borderRadius: AppSettingsStyle.controlRadius,
        ),
        title: Row(
          children: [
            Expanded(
              // 保留悬停的完整路径提示，避免 Tooltip 抢走长按复制手势。
              child: TooltipTheme(
                data: TooltipTheme.of(
                  context,
                ).copyWith(triggerMode: TooltipTriggerMode.manual),
                child: GestureDetector(
                  onLongPress: group.workspacePath.isEmpty
                      ? null
                      : () => _copyPath(context),
                  behavior: HitTestBehavior.opaque,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: WorkspacePathText(
                        path: group.workspacePath,
                        emptyLabel: context.tr('未指定目录'),
                        style: text.bodySmall?.copyWith(
                          fontWeight: FontWeight.w600,
                          color: tokens.textSecondary,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Text(
              group.truncated
                  ? '${group.threads.length}/${group.totalCount}'
                  : '${group.threads.length}',
              style: text.labelSmall?.copyWith(color: tokens.textMuted),
            ),
          ],
        ),
        children: expanded
            ? [for (final thread in group.threads) _thread(context, thread)]
            : const [],
      ),
    );
  }

  Widget _thread(BuildContext context, ImportableThreadModel thread) {
    final tokens = context.appThemeTokens;
    final text = Theme.of(context).textTheme;
    final importing =
        importingThread?.provider == thread.provider &&
        importingThread?.id == thread.id;
    return ListTile(
      key: ValueKey('import-thread-${thread.provider}-${thread.id}'),
      contentPadding: const EdgeInsets.symmetric(horizontal: 12),
      minVerticalPadding: 6,
      minTileHeight: 64,
      dense: true,
      titleTextStyle: text.bodyMedium?.copyWith(
        color: tokens.textPrimary,
        fontWeight: FontWeight.w600,
      ),
      subtitleTextStyle: text.bodySmall?.copyWith(color: tokens.textMuted),
      tileColor: importing ? tokens.primarySoft : null,
      title: Text(thread.title, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            thread.preview.isEmpty
                ? thread.providerLabel
                : '${thread.providerLabel} · ${thread.preview}',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          if (importing) _ImportProgress(thread: thread, job: importJob),
        ],
      ),
      trailing: importing
          ? const SizedBox.square(
              dimension: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : Tooltip(
              message: context.tr(
                thread.hasReplayableHistory ? '可查看历史' : '仅关联会话',
              ),
              child: Icon(
                thread.hasReplayableHistory
                    ? Icons.history_rounded
                    : Icons.link_rounded,
                size: 18,
                color: tokens.textMuted,
              ),
            ),
      onTap: importingThread == null ? () => onImport(thread) : null,
    );
  }
}

class _ImportProgress extends StatelessWidget {
  const _ImportProgress({required this.thread, required this.job});
  final ImportableThreadModel thread;
  final SessionImportJobModel? job;

  @override
  Widget build(BuildContext context) {
    final progress = job?.progress ?? 0;
    final stage = switch (job?.status) {
      SessionImportJobStatus.reading => '读取历史',
      SessionImportJobStatus.persisting => '写入历史',
      SessionImportJobStatus.completed => '导入完成',
      SessionImportJobStatus.failed => '导入失败',
      _ => '等待导入',
    };
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            label: context.tr('导入进度'),
            value: '$progress%',
            child: LinearProgressIndicator(
              key: ValueKey('session-import-progress-${thread.id}'),
              value: job?.progressValue ?? 0,
              minHeight: 4,
              borderRadius: BorderRadius.circular(3),
            ),
          ),
          const SizedBox(height: 4),
          Text(
            '${context.tr(stage)} · $progress%',
            style: Theme.of(context).textTheme.labelSmall,
          ),
        ],
      ),
    );
  }
}
