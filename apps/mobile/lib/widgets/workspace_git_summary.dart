import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../models/workspace_git_status.dart';
import 'workspace_git_rows.dart';

class WorkspaceGitSummary extends StatelessWidget {
  const WorkspaceGitSummary({
    super.key,
    required this.page,
    required this.workspace,
  });
  final WorkspaceGitStatusModel? page;
  final String workspace;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final branch = page?.detached == true
        ? AppText.current('游离 HEAD')
        : page?.branch ?? 'Git';
    final repository = page?.repositoryRoot ?? workspace;
    final time = page?.sampledAt?.toLocal();
    String two(int n) => n.toString().padLeft(2, '0');
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                Icons.account_tree_outlined,
                size: 18,
                color: colors.primary,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Tooltip(
                  message: branch,
                  child: Text(
                    branch,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Text(
                AppText.current('只读'),
                style: theme.textTheme.labelSmall?.copyWith(
                  color: colors.onSurfaceVariant,
                ),
              ),
            ],
          ),
          const SizedBox(height: 7),
          Row(
            children: [
              Expanded(
                child: Tooltip(
                  message: repository,
                  child: Text(
                    repository,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: colors.onSurfaceVariant,
                    ),
                  ),
                ),
              ),
              if (time != null) ...[
                const SizedBox(width: 12),
                Tooltip(
                  message:
                      '${AppText.current('采样时间')} ${formatWorkspaceGitTime(time)}',
                  child: Text(
                    '${two(time.hour)}:${two(time.minute)}',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: colors.onSurfaceVariant,
                    ),
                  ),
                ),
              ],
            ],
          ),
          if (page?.isRepository == true) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 14,
              runSpacing: 6,
              children: [
                for (final item in <(String, int?)>[
                  ('暂存', page!.staged),
                  ('未暂存', page!.unstaged),
                  ('未跟踪', page!.untracked),
                ])
                  Text(
                    '${AppText.current(item.$1)} ${item.$2 ?? AppText.current('未提供')}',
                    style: theme.textTheme.labelMedium?.copyWith(
                      color: colors.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class WorkspaceGitViewSwitch extends StatelessWidget {
  const WorkspaceGitViewSwitch({
    super.key,
    required this.files,
    required this.onChanged,
  });
  final bool files;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 2, 18, 10),
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: colors.surfaceContainerHighest.withValues(alpha: .5),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Padding(
          padding: const EdgeInsets.all(3),
          child: Row(
            children: [
              for (final value in [false, true])
                Expanded(
                  child: Semantics(
                    selected: value == files,
                    child: Material(
                      color: value == files
                          ? colors.surface
                          : Colors.transparent,
                      borderRadius: BorderRadius.circular(8),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(8),
                        onTap: () => onChanged(value),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 44),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 10,
                            ),
                            child: Text(
                              AppText.current(value ? '文件变更' : '提交记录'),
                              textAlign: TextAlign.center,
                              style: theme.textTheme.labelLarge?.copyWith(
                                fontWeight: value == files
                                    ? FontWeight.w700
                                    : FontWeight.w500,
                                color: value == files
                                    ? colors.primary
                                    : colors.onSurfaceVariant,
                              ),
                            ),
                          ),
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
  }
}
