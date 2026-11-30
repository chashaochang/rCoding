import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/directory_entry.dart';
import '../models/session_change.dart';
import '../models/workspace_file_reference.dart';
import '../services/gateway_api.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_dialog.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_toast.dart';
import '../widgets/workspace_git_panel.dart';
import 'document_viewer_screen.dart';
import 'session_file_diff_screen.dart';
import 'workspace_text_file_viewer_screen.dart';

enum WorkspaceFileBrowserInitialTab { changes, files, git }

class WorkspaceFileBrowserScreen extends StatefulWidget {
  const WorkspaceFileBrowserScreen({
    super.key,
    required this.config,
    required this.sessionId,
    required this.workspacePath,
    this.initialTab = WorkspaceFileBrowserInitialTab.files,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final String sessionId;
  final String workspacePath;
  final WorkspaceFileBrowserInitialTab initialTab;
  final GatewayApi gatewayApi;

  @override
  State<WorkspaceFileBrowserScreen> createState() =>
      _WorkspaceFileBrowserScreenState();
}

class _WorkspaceFileBrowserScreenState extends State<WorkspaceFileBrowserScreen>
    with SingleTickerProviderStateMixin {
  late final GatewayApi _gatewayApi = widget.gatewayApi;
  late final TabController _tabController;
  bool _loadingDirectory = true;
  bool _loadingChanges = true;
  String? _directoryErrorMessage;
  String? _changesErrorMessage;
  String _currentPath = '';
  String? _parentPath;
  List<DirectoryEntryModel> _entries = const [];
  SessionChangesSummaryModel _changes = SessionChangesSummaryModel.empty();
  bool _gitActive = false;
  int _gitRefreshVersion = 0;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(
      length: 3,
      vsync: this,
      initialIndex: widget.initialTab.index,
    );
    _gitActive = _tabController.index == 2;
    _tabController.addListener(_onTabChanged);
    _loadDirectory('');
    _loadChanges();
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  void _onTabChanged() {
    final active = _tabController.index == 2;
    if (active != _gitActive) setState(() => _gitActive = active);
  }

  String _displayPath() => _currentPath.isEmpty ? './' : './$_currentPath';

  String _formatSize(int? bytes) {
    if (bytes == null) {
      return '';
    }
    if (bytes < 1024) {
      return '$bytes B';
    }
    final kb = bytes / 1024;
    if (kb < 1024) {
      return '${kb.toStringAsFixed(kb >= 100 ? 0 : 1)} KB';
    }
    final mb = kb / 1024;
    return '${mb.toStringAsFixed(mb >= 100 ? 0 : 1)} MB';
  }

  Future<void> _loadChanges() async {
    setState(() {
      _loadingChanges = true;
      _changesErrorMessage = null;
    });

    try {
      final changes = await _gatewayApi.fetchSessionChanges(
        widget.config,
        widget.sessionId,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _changes = changes;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _changesErrorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _loadingChanges = false;
        });
      }
    }
  }

  Future<void> _loadDirectory(String path) async {
    setState(() {
      _loadingDirectory = true;
      _directoryErrorMessage = null;
    });

    try {
      final result = await _gatewayApi.listWorkspaceDirectory(
        widget.config,
        workspacePath: widget.workspacePath,
        path: path,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _currentPath = result.path;
        _parentPath = result.parentPath;
        _entries = result.entries;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _directoryErrorMessage = error.toString().replaceFirst(
          'Exception: ',
          '',
        );
      });
    } finally {
      if (mounted) {
        setState(() {
          _loadingDirectory = false;
        });
      }
    }
  }

  Future<void> _copyPath(String path) async {
    await Clipboard.setData(ClipboardData(text: path));
    if (!mounted) {
      return;
    }
    AppToast.showSuccess(context, context.tr('已复制路径'));
  }

  void _returnReference(WorkspaceFileReferenceModel reference) {
    Navigator.of(context).pop(reference);
  }

  bool _isMarkdownFile(DirectoryEntryModel entry) {
    if (entry.isDirectory) {
      return false;
    }
    final lowerName = entry.name.toLowerCase();
    return lowerName.endsWith('.md') || lowerName.endsWith('.markdown');
  }

  Future<void> _openFile(DirectoryEntryModel entry) async {
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AppDialog(
        title: Row(
          children: [
            const SizedBox(
              width: 22,
              height: 22,
              child: CircularProgressIndicator(strokeWidth: 2.4),
            ),
            const SizedBox(width: 14),
            Flexible(child: Text(context.tr('正在加载文件'))),
          ],
        ),
      ),
    );

    try {
      final document = await _gatewayApi.fetchWorkspaceFile(
        widget.config,
        workspacePath: widget.workspacePath,
        path: entry.path,
      );
      if (!mounted) {
        return;
      }
      Navigator.of(context, rootNavigator: true).pop();
      await Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (context) => _isMarkdownFile(entry)
              ? DocumentViewerScreen(document: document)
              : WorkspaceTextFileViewerScreen(
                  document: document,
                  path: entry.path,
                ),
        ),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      Navigator.of(context, rootNavigator: true).pop();
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  Future<void> _openEntry(DirectoryEntryModel entry) async {
    if (entry.isDirectory) {
      await _loadDirectory(entry.path);
      return;
    }

    final action = await showAppModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              dense: true,
              leading: const Icon(Icons.visibility_outlined),
              title: Text(context.tr('查看')),
              subtitle: Text(
                entry.path,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              onTap: () => Navigator.of(context).pop('view'),
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.alternate_email_rounded),
              title: Text(context.tr('引用')),
              subtitle: Text(
                entry.path,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              onTap: () => Navigator.of(context).pop('reference'),
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.copy_rounded),
              title: Text(context.tr('复制路径')),
              onTap: () => Navigator.of(context).pop('copy'),
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.close_rounded),
              title: Text(context.tr('取消')),
              onTap: () => Navigator.of(context).pop('cancel'),
            ),
          ],
        ),
      ),
    );

    if (!mounted) {
      return;
    }
    if (action == 'view') {
      await _openFile(entry);
    } else if (action == 'reference') {
      _returnReference(
        WorkspaceFileReferenceModel(
          name: entry.name,
          path: entry.path,
          size: entry.size ?? 0,
          modifiedAt: entry.modifiedAt,
        ),
      );
    } else if (action == 'copy') {
      await _copyPath(entry.path);
    }
  }

  Future<void> _openChangedFile(SessionChangedFileModel file) async {
    final reference = await Navigator.of(context)
        .push<WorkspaceFileReferenceModel>(
          MaterialPageRoute(
            builder: (context) => SessionFileDiffScreen(
              config: widget.config,
              sessionId: widget.sessionId,
              workspacePath: widget.workspacePath,
              file: file,
              gatewayApi: _gatewayApi,
            ),
          ),
        );
    if (!mounted || reference == null) {
      return;
    }
    _returnReference(reference);
  }

  Widget _buildChangedFileTile(SessionChangedFileModel file) {
    final colorScheme = Theme.of(context).colorScheme;
    final statusLabel = switch (file.status) {
      'added' => context.tr('新增'),
      'deleted' => context.tr('删除'),
      'renamed' => context.tr('重命名'),
      'modified' => context.tr('修改'),
      _ => context.tr('变更'),
    };

    return ListTile(
      dense: true,
      minLeadingWidth: 22,
      minVerticalPadding: 8,
      horizontalTitleGap: 8,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
      leading: SizedBox(
        width: 22,
        child: Icon(
          file.hasLargeDiff
              ? Icons.data_object_rounded
              : Icons.difference_outlined,
          size: 19,
          color: colorScheme.primary,
        ),
      ),
      title: Text(file.path, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: Text(
        '$statusLabel · +${file.insertions} / -${file.deletions}'
        '${file.hasLargeDiff ? context.tr(' · 大 diff') : ''}',
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
      trailing: const Icon(Icons.chevron_right_rounded, size: 18),
      onTap: () => _openChangedFile(file),
    );
  }

  Widget _buildEntryTile(DirectoryEntryModel entry) {
    final colorScheme = Theme.of(context).colorScheme;
    final subtitle = entry.isDirectory
        ? context.tr('目录')
        : _formatSize(entry.size).isEmpty
        ? context.tr('文件')
        : _formatSize(entry.size);

    return ListTile(
      dense: true,
      minLeadingWidth: 22,
      minVerticalPadding: 8,
      horizontalTitleGap: 8,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
      leading: SizedBox(
        width: 22,
        child: Icon(
          entry.isDirectory
              ? Icons.folder_outlined
              : Icons.description_outlined,
          size: 19,
          color: entry.isDirectory ? colorScheme.primary : colorScheme.tertiary,
        ),
      ),
      title: Text(entry.name, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis),
      trailing: Icon(
        entry.isDirectory
            ? Icons.chevron_right_rounded
            : Icons.more_horiz_rounded,
        size: 18,
      ),
      onTap: () => _openEntry(entry),
    );
  }

  Widget _buildChangesTab() {
    if (_loadingChanges) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_changesErrorMessage != null) {
      return _ErrorPanel(message: _changesErrorMessage!, onRetry: _loadChanges);
    }
    if (_changes.files.isEmpty) {
      return _EmptyPanel(
        icon: Icons.difference_outlined,
        message: context.tr('当前会话还没有可审阅的文件改动。'),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: double.infinity,
          margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          decoration: BoxDecoration(
            color: context.appThemeTokens.surface,
            borderRadius: AppSettingsStyle.panelRadius,
          ),
          padding: const EdgeInsets.all(16),
          child: Text(
            AppText.workspaceChangeSummary(
              fileCount: _changes.changedFilesCount,
              insertions: _changes.insertions,
              deletions: _changes.deletions,
              hasLargeDiff: _changes.hasLargeDiff,
            ),
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w800),
          ),
        ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _loadChanges,
            child: ListView.builder(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
              itemCount: _changes.files.length,
              itemBuilder: (context, index) =>
                  _buildChangedFileTile(_changes.files[index]),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildFilesTab() {
    final colorScheme = Theme.of(context).colorScheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: double.infinity,
          margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          decoration: BoxDecoration(
            color: context.appThemeTokens.surface,
            borderRadius: AppSettingsStyle.panelRadius,
          ),
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _displayPath(),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(
                  context,
                ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 2),
              Text(
                context.tr('文件可直接查看，也可引用给会话。'),
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: colorScheme.onSurfaceVariant,
                  height: 1.2,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        ),
        if (_directoryErrorMessage != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 14, 18, 4),
            child: Text(
              _directoryErrorMessage!,
              style: TextStyle(color: colorScheme.error),
            ),
          ),
        Expanded(
          child: _loadingDirectory
              ? const Center(child: CircularProgressIndicator())
              : _entries.isEmpty
              ? _EmptyPanel(
                  icon: Icons.folder_off_outlined,
                  message: context.tr('当前目录没有可浏览的子目录或文件。'),
                )
              : RefreshIndicator(
                  onRefresh: () => _loadDirectory(_currentPath),
                  child: ListView.builder(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                    itemBuilder: (context, index) =>
                        _buildEntryTile(_entries[index]),
                    itemCount: _entries.length,
                  ),
                ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(context.trCompact('文件')),
        bottom: TabBar(
          controller: _tabController,
          tabs: [
            Tab(text: context.trCompact('改动')),
            Tab(text: context.trCompact('文件')),
            const Tab(text: 'Git'),
          ],
        ),
        actions: [
          IconButton(
            onPressed: _gitActive || _loadingDirectory || _parentPath == null
                ? null
                : () => _loadDirectory(_parentPath!),
            icon: const Icon(Icons.arrow_upward_rounded),
            tooltip: context.trCompact('上一级'),
          ),
          IconButton(
            onPressed: () {
              if (_tabController.index == 0) {
                _loadChanges();
              } else if (_tabController.index == 2) {
                setState(() => _gitRefreshVersion++);
              } else {
                _loadDirectory(_currentPath);
              }
            },
            icon: const Icon(Icons.refresh_rounded),
            tooltip: context.trCompact('刷新'),
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: TabBarView(
          controller: _tabController,
          children: [
            _buildChangesTab(),
            _buildFilesTab(),
            WorkspaceGitPanel(
              config: widget.config,
              workspacePath: widget.workspacePath,
              gatewayApi: _gatewayApi,
              active: _gitActive,
              refreshVersion: _gitRefreshVersion,
            ),
          ],
        ),
      ),
    );
  }
}

class _EmptyPanel extends StatelessWidget {
  const _EmptyPanel({required this.icon, required this.message});

  final IconData icon;
  final String message;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 42, color: colorScheme.onSurfaceVariant),
            const SizedBox(height: 12),
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ErrorPanel extends StatelessWidget {
  const _ErrorPanel({required this.message, required this.onRetry});

  final String message;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.error_outline_rounded,
              size: 42,
              color: colorScheme.error,
            ),
            const SizedBox(height: 12),
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 14),
            OutlinedButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh_rounded),
              label: Text(context.trCompact('重试')),
            ),
          ],
        ),
      ),
    );
  }
}
