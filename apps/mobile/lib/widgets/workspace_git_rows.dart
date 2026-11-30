import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../models/workspace_git_status.dart';

String formatWorkspaceGitTime(DateTime? time) {
  if (time == null) return AppText.current('时间未提供');
  final local = time.toLocal();
  String two(int n) => n.toString().padLeft(2, '0');
  return '${local.year}-${two(local.month)}-${two(local.day)} '
      '${two(local.hour)}:${two(local.minute)}';
}

class WorkspaceGitCommitRow extends StatelessWidget {
  const WorkspaceGitCommitRow({
    super.key,
    required this.commit,
    this.first = false,
    this.last = false,
  });
  final WorkspaceGitCommitModel commit;
  final bool first, last;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final secondary = theme.textTheme.bodySmall?.copyWith(
      color: colors.onSurfaceVariant,
      height: 1.4,
    );
    final subject = commit.subject?.isNotEmpty == true
        ? commit.subject!
        : AppText.current('无提交说明');
    // 线跟随实际行高，标题换行或系统大字体时不会断开或压住元信息。
    return Stack(
      children: [
        if (!(first && last))
          Positioned(
            left: 5,
            top: first ? 23 : 0,
            bottom: last ? null : 0,
            width: 1,
            height: last ? 23 : null,
            child: ColoredBox(
              color: colors.outlineVariant.withValues(alpha: .65),
            ),
          ),
        Positioned(
          left: 1,
          top: 19,
          child: Container(
            width: 9,
            height: 9,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: first ? colors.primary : colors.surface,
              border: Border.all(
                color: first ? colors.primary : colors.outline,
                width: 2,
              ),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(26, 14, 0, 19),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Tooltip(
                message: subject,
                child: Text(
                  subject,
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodyLarge?.copyWith(
                    fontWeight: FontWeight.w600,
                    height: 1.45,
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 10,
                runSpacing: 5,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  if (commit.author?.isNotEmpty == true)
                    Text(
                      commit.author!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: secondary,
                    ),
                  Text(
                    formatWorkspaceGitTime(commit.committedAt),
                    style: secondary,
                  ),
                  if (commit.shortHash?.isNotEmpty == true)
                    Tooltip(
                      message: commit.hash ?? commit.shortHash!,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: colors.surfaceContainerHighest.withValues(
                            alpha: .65,
                          ),
                          borderRadius: BorderRadius.circular(5),
                        ),
                        child: Text(
                          commit.shortHash!,
                          style: secondary?.copyWith(
                            fontFamily: 'JetBrainsMono',
                            fontFamilyFallback: const ['monospace'],
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class WorkspaceGitFileRow extends StatelessWidget {
  const WorkspaceGitFileRow({super.key, required this.entry});
  final WorkspaceGitEntryModel entry;

  String _status(String value) => AppText.current(switch (value) {
    'M' => '修改',
    'A' => '新增',
    'D' => '删除',
    'R' => '重命名',
    'C' => '复制',
    'T' => '类型变更',
    'U' => '冲突',
    _ => '其他变化',
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final slash = entry.path.lastIndexOf('/');
    final name = entry.path.substring(slash + 1);
    final directory = slash > 0 ? entry.path.substring(0, slash) : null;
    final color = entry.isConflicted ? colors.error : colors.primary;
    final labels = <String>[
      if (entry.isUntracked)
        AppText.current('未跟踪')
      else if (entry.isConflicted)
        AppText.current('冲突')
      else ...[
        if (entry.indexStatus != ' ')
          '${AppText.current('暂存')} · ${_status(entry.indexStatus)}',
        if (entry.worktreeStatus != ' ')
          '${AppText.current('未暂存')} · ${_status(entry.worktreeStatus)}',
      ],
    ];
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 13),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: color.withValues(alpha: .08),
              borderRadius: BorderRadius.circular(9),
            ),
            child: Icon(
              entry.isConflicted
                  ? Icons.warning_amber_rounded
                  : Icons.description_outlined,
              color: color,
              size: 18,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Tooltip(
                  message: entry.path,
                  child: Text(
                    name,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                if (directory != null) ...[
                  const SizedBox(height: 3),
                  Text(
                    directory,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: colors.onSurfaceVariant,
                    ),
                  ),
                ],
                if (entry.originalPath != null) ...[
                  const SizedBox(height: 4),
                  Tooltip(
                    message: '${entry.originalPath} → ${entry.path}',
                    child: Text(
                      '${entry.originalPath} → ${entry.path}',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: colors.onSurfaceVariant,
                      ),
                    ),
                  ),
                ],
                const SizedBox(height: 7),
                Wrap(
                  spacing: 6,
                  runSpacing: 5,
                  children: [
                    for (final label in labels)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 7,
                          vertical: 3,
                        ),
                        decoration: BoxDecoration(
                          color:
                              (entry.isUntracked
                                      ? colors.onSurfaceVariant
                                      : color)
                                  .withValues(alpha: .08),
                          borderRadius: BorderRadius.circular(5),
                        ),
                        child: Text(
                          label,
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: entry.isUntracked
                                ? colors.onSurfaceVariant
                                : color,
                          ),
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
