import 'package:flutter/material.dart';
import '../l10n/app_text.dart';

class WorkspaceGitListFooter extends StatelessWidget {
  const WorkspaceGitListFooter({
    super.key,
    required this.files,
    required this.count,
    required this.hasMore,
    required this.truncated,
    required this.loading,
    this.error,
    required this.onRetry,
  });
  final bool files, hasMore, truncated, loading;
  final int count;
  final String? error;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(0, 16, 0, 28),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (loading) ...[
            const SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            const SizedBox(height: 10),
            Text(AppText.current('正在加载更多')),
          ] else if (error != null) ...[
            Text(
              error!,
              textAlign: TextAlign.center,
              style: theme.textTheme.bodySmall?.copyWith(color: colors.error),
            ),
            TextButton(onPressed: onRetry, child: Text(AppText.current('重试'))),
          ] else ...[
            if (count > 0)
              Text(
                '${AppText.current(files ? '已显示文件' : '已显示提交')} $count',
                style: theme.textTheme.labelMedium?.copyWith(
                  color: colors.onSurfaceVariant,
                ),
              ),
            const SizedBox(height: 5),
            Text(
              AppText.current(
                truncated
                    ? (files ? '已达到本次读取上限，部分文件未显示。' : '已达到本次读取上限，部分提交未显示。')
                    : hasMore
                    ? '上滑加载更多'
                    : files
                    ? '已显示全部文件变更'
                    : '已显示全部提交',
              ),
              textAlign: TextAlign.center,
              style: theme.textTheme.bodySmall?.copyWith(
                color: colors.onSurfaceVariant,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class WorkspaceGitPlaceholder extends StatelessWidget {
  const WorkspaceGitPlaceholder({
    super.key,
    required this.message,
    this.loading = false,
    this.error,
    this.onRetry,
  });
  final String message;
  final bool loading;
  final String? error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 48, horizontal: 12),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (loading)
          const CircularProgressIndicator(strokeWidth: 2)
        else
          Icon(
            error == null ? Icons.source_outlined : Icons.error_outline_rounded,
            size: 32,
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        const SizedBox(height: 14),
        Text(message, textAlign: TextAlign.center),
        if (error != null) ...[
          const SizedBox(height: 8),
          Text(
            error!,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ],
        if (onRetry != null)
          TextButton(onPressed: onRetry, child: Text(AppText.current('重试'))),
      ],
    ),
  );
}
