import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/directory_entry.dart';
import '../models/workspace_file_reference.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_settings_style.dart';

class WorkspaceReferencePathBar extends StatelessWidget {
  const WorkspaceReferencePathBar({
    super.key,
    required this.searchMode,
    required this.loading,
    required this.displayPath,
    required this.onUp,
    required this.onRefresh,
  });

  final bool searchMode;
  final bool loading;
  final String displayPath;
  final VoidCallback? onUp;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      padding: const EdgeInsets.fromLTRB(4, 4, 8, 4),
      child: Row(
        children: [
          IconButton(
            key: const ValueKey('workspace-reference-up-directory'),
            tooltip: context.tr('上一级'),
            onPressed: loading || searchMode ? null : onUp,
            icon: const Icon(Icons.arrow_upward_rounded, size: 20),
          ),
          Expanded(
            child: Text(
              searchMode ? context.tr('搜索整个工作区') : displayPath,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w800),
            ),
          ),
          if (!searchMode)
            IconButton(
              tooltip: context.tr('刷新'),
              onPressed: loading ? null : onRefresh,
              icon: const Icon(Icons.refresh_rounded, size: 20),
            ),
        ],
      ),
    );
  }
}

class WorkspaceReferenceDirectoryBody extends StatelessWidget {
  const WorkspaceReferenceDirectoryBody({
    super.key,
    required this.entries,
    required this.loading,
    required this.errorMessage,
    required this.selectedPaths,
    required this.onRefresh,
    required this.onRetry,
    required this.onOpenDirectory,
    required this.onToggleFile,
  });

  final List<DirectoryEntryModel> entries;
  final bool loading;
  final String? errorMessage;
  final Set<String> selectedPaths;
  final Future<void> Function() onRefresh;
  final VoidCallback onRetry;
  final ValueChanged<String> onOpenDirectory;
  final ValueChanged<DirectoryEntryModel> onToggleFile;

  @override
  Widget build(BuildContext context) {
    if (loading && entries.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    if (errorMessage != null) {
      return WorkspaceReferenceErrorPanel(
        message: errorMessage!,
        onRetry: onRetry,
      );
    }
    if (entries.isEmpty) {
      return WorkspaceReferenceEmptyPanel(message: context.tr('当前目录没有可引用的文件。'));
    }

    return Stack(
      children: [
        // 保留旧列表避免切换目录时界面跳空，但加载完成前不允许继续操作旧路径。
        IgnorePointer(
          ignoring: loading,
          child: RefreshIndicator(
            onRefresh: onRefresh,
            child: ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 20),
              itemCount: entries.length,
              separatorBuilder: (_, _) => const SizedBox(height: 8),
              itemBuilder: (context, index) {
                final entry = entries[index];
                return WorkspaceReferenceDirectoryTile(
                  entry: entry,
                  selected: selectedPaths.contains(entry.path),
                  enabled: !loading,
                  onTap: entry.isDirectory
                      ? () => onOpenDirectory(entry.path)
                      : () => onToggleFile(entry),
                );
              },
            ),
          ),
        ),
        if (loading)
          const Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: LinearProgressIndicator(minHeight: 2),
          ),
      ],
    );
  }
}

class WorkspaceReferenceDirectoryTile extends StatelessWidget {
  const WorkspaceReferenceDirectoryTile({
    super.key,
    required this.entry,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final DirectoryEntryModel entry;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ListTile(
      enabled: enabled,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      selected: selected,
      selectedTileColor: tokens.primarySoft,
      leading: Icon(
        entry.isDirectory
            ? Icons.folder_outlined
            : selected
            ? Icons.check_circle_rounded
            : Icons.insert_drive_file_outlined,
        color: entry.isDirectory || selected
            ? Theme.of(context).colorScheme.primary
            : tokens.textSecondary,
      ),
      title: Text(entry.name, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: Text(
        entry.isDirectory
            ? context.tr('目录')
            : WorkspaceFileReferenceModel(
                name: entry.name,
                path: entry.path,
                size: entry.size ?? 0,
                modifiedAt: entry.modifiedAt,
              ).readableSize,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
      trailing: entry.isDirectory
          ? const Icon(Icons.chevron_right_rounded, size: 20)
          : selected
          ? Icon(
              Icons.check_rounded,
              color: Theme.of(context).colorScheme.primary,
            )
          : null,
      onTap: enabled ? onTap : null,
    );
  }
}

class WorkspaceReferenceSearchBody extends StatelessWidget {
  const WorkspaceReferenceSearchBody({
    super.key,
    required this.results,
    required this.searching,
    required this.errorMessage,
    required this.selectedPaths,
    required this.onRetry,
    required this.onToggleFile,
  });

  final List<WorkspaceFileReferenceModel> results;
  final bool searching;
  final String? errorMessage;
  final Set<String> selectedPaths;
  final VoidCallback onRetry;
  final ValueChanged<WorkspaceFileReferenceModel> onToggleFile;

  @override
  Widget build(BuildContext context) {
    if (searching && results.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    if (errorMessage != null) {
      return WorkspaceReferenceErrorPanel(
        message: errorMessage!,
        onRetry: onRetry,
      );
    }
    if (results.isEmpty) {
      return WorkspaceReferenceEmptyPanel(
        message: searching ? context.tr('搜索中...') : context.tr('没有匹配的文件'),
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 20),
      itemCount: results.length,
      separatorBuilder: (_, _) => const SizedBox(height: 8),
      itemBuilder: (context, index) {
        final file = results[index];
        final selected = selectedPaths.contains(file.path);
        return ListTile(
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 8,
          ),
          selected: selected,
          selectedTileColor: context.appThemeTokens.primarySoft,
          leading: Icon(
            selected
                ? Icons.check_circle_rounded
                : Icons.insert_drive_file_outlined,
            color: selected
                ? Theme.of(context).colorScheme.primary
                : context.appThemeTokens.textSecondary,
          ),
          title: Text(file.name, maxLines: 1, overflow: TextOverflow.ellipsis),
          subtitle: Text(
            '${file.path}\n${file.readableSize}',
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          isThreeLine: true,
          trailing: selected
              ? Icon(
                  Icons.check_rounded,
                  color: Theme.of(context).colorScheme.primary,
                )
              : null,
          onTap: () => onToggleFile(file),
        );
      },
    );
  }
}

class WorkspaceReferenceSelectedFiles extends StatelessWidget {
  const WorkspaceReferenceSelectedFiles({
    super.key,
    required this.files,
    required this.onRemove,
  });

  final List<WorkspaceFileReferenceModel> files;
  final ValueChanged<WorkspaceFileReferenceModel> onRemove;

  @override
  Widget build(BuildContext context) {
    if (files.isEmpty) {
      return const SizedBox.shrink();
    }
    return SizedBox(
      height: 32 + MediaQuery.textScalerOf(context).scale(20),
      child: ListView.separated(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        scrollDirection: Axis.horizontal,
        itemCount: files.length,
        separatorBuilder: (_, _) => const SizedBox(width: 8),
        itemBuilder: (context, index) {
          final file = files[index];
          return InputChip(
            label: Text(file.name),
            onDeleted: () => onRemove(file),
          );
        },
      ),
    );
  }
}

class WorkspaceReferenceEmptyPanel extends StatelessWidget {
  const WorkspaceReferenceEmptyPanel({super.key, required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Text(
          message,
          textAlign: TextAlign.center,
          style: TextStyle(color: context.appThemeTokens.textSecondary),
        ),
      ),
    );
  }
}

class WorkspaceReferenceErrorPanel extends StatelessWidget {
  const WorkspaceReferenceErrorPanel({
    super.key,
    required this.message,
    required this.onRetry,
  });

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              message,
              textAlign: TextAlign.center,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: onRetry, child: Text(context.tr('重试'))),
          ],
        ),
      ),
    );
  }
}
