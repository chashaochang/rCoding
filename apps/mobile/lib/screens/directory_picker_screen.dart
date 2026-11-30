import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/app_floating_bottom_bar.dart';
import '../theme/app_floating_style.dart';
import '../constants/default_paths.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/directory_entry.dart';
import '../services/gateway_api.dart';
import '../widgets/app_toast.dart';

class DirectoryPickerScreen extends StatefulWidget {
  const DirectoryPickerScreen({
    super.key,
    required this.config,
    required this.initialPath,
    this.allowedRoots = const [],
    this.defaultRoot = defaultWorkspacePath,
  });

  final AuthConfig config;
  final String initialPath;
  final List<String> allowedRoots;
  final String defaultRoot;

  @override
  State<DirectoryPickerScreen> createState() => _DirectoryPickerScreenState();
}

class _DirectoryPickerScreenState extends State<DirectoryPickerScreen> {
  final GatewayApi _gatewayApi = GatewayApi();
  final TextEditingController _pathController = TextEditingController();
  bool _loading = true;
  String? _errorMessage;
  late String _currentPath;
  late String _parentPath;
  List<DirectoryEntryModel> _entries = const [];

  @override
  void initState() {
    super.initState();
    final fallbackRoot = widget.defaultRoot.trim().isEmpty
        ? defaultWorkspacePath
        : widget.defaultRoot.trim();
    final initialPath = widget.initialPath.trim().isEmpty
        ? fallbackRoot
        : widget.initialPath.trim();
    // 先把初始路径同步到当前状态，避免界面一打开就退回到根目录。
    _currentPath = initialPath;
    _parentPath = _parentOf(initialPath);
    _pathController.text = initialPath;
    _loadDirectory(initialPath);
  }

  @override
  void dispose() {
    _pathController.dispose();
    super.dispose();
  }

  String _normalizePath(String path) {
    final trimmed = path.trim();
    if (trimmed.isEmpty) {
      return '/';
    }

    return trimmed;
  }

  String _parentOf(String path) {
    if (path == '/' || path.isEmpty) {
      return '/';
    }

    final lastSlash = path.lastIndexOf('/');
    if (lastSlash <= 0) {
      return '/';
    }

    final parent = path.substring(0, lastSlash);
    return parent.isEmpty ? '/' : parent;
  }

  List<String> get _availableRoots {
    final roots = <String>[];
    for (final root in [...widget.allowedRoots, widget.defaultRoot]) {
      final normalized = root.trim();
      if (normalized.isEmpty || roots.contains(normalized)) {
        continue;
      }
      roots.add(normalized);
    }
    return roots;
  }

  Future<void> _loadDirectory(String path) async {
    final targetPath = _normalizePath(path);
    setState(() {
      _loading = true;
      _errorMessage = null;
    });

    try {
      final result = await _gatewayApi.listDirectory(widget.config, targetPath);
      // 请求返回前页面可能已关闭，此时 setState 会抛异常。
      if (!mounted) {
        return;
      }
      setState(() {
        _currentPath = result.path;
        _parentPath = result.parentPath;
        _entries = result.entries;
        _pathController.text = result.path;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
        // 失败时保留用户当前看到的路径，避免 UI 退回到根目录。
        _pathController.text = _currentPath;
      });
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
        });
      }
    }
  }

  Future<void> _openEntry(DirectoryEntryModel entry) async {
    if (entry.isDirectory) {
      await _loadDirectory(entry.path);
      return;
    }

    AppToast.show(context, context.tr('这里只查看目录列表，不预览文件内容。'));
  }

  void _confirmCurrentPath() {
    Navigator.of(context).pop(_currentPath);
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(context.trCompact('选择工作区目录')),
        actions: [
          IconButton(
            onPressed: _loading ? null : () => _loadDirectory(_parentPath),
            icon: const Icon(Icons.arrow_upward),
            tooltip: context.trCompact('上一级'),
          ),
          IconButton(
            onPressed: _loading
                ? null
                : () => _loadDirectory(
                    _pathController.text.trim().isEmpty
                        ? _currentPath
                        : _pathController.text.trim(),
                  ),
            icon: const Icon(Icons.refresh),
            tooltip: context.trCompact('刷新'),
          ),
        ],
      ),
      bottomNavigationBar: AppFloatingBottomBar(
        child: FilledButton(
          onPressed: _loading ? null : _confirmCurrentPath,
          style: FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(AppFloatingStyle.controlHeight),
            shape: const StadiumBorder(),
          ),
          child: Text(
            AppText.useCurrentFolder(_currentPath),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ),
      ),
      body: SafeArea(
        top: false,
        child: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.all(16),
              sliver: SliverToBoxAdapter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          TextField(
                            controller: _pathController,
                            decoration: InputDecoration(
                              labelText: context.tr('目录路径'),
                              hintText: widget.defaultRoot.trim().isEmpty
                                  ? defaultWorkspacePath
                                  : widget.defaultRoot.trim(),
                            ),
                            onSubmitted: (value) => _loadDirectory(
                              value.trim().isEmpty
                                  ? _currentPath
                                  : value.trim(),
                            ),
                          ),
                          if (_availableRoots.length > 1) ...[
                            const SizedBox(height: 12),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: _availableRoots.map((root) {
                                final selected =
                                    _currentPath == root ||
                                    _currentPath.startsWith('$root/');
                                return ChoiceChip(
                                  label: Text(root),
                                  selected: selected,
                                  onSelected: _loading
                                      ? null
                                      : (_) => unawaited(_loadDirectory(root)),
                                );
                              }).toList(),
                            ),
                          ],
                          const SizedBox(height: 12),
                          Align(
                            alignment: Alignment.centerRight,
                            child: Text(
                              AppText.currentFolder(_currentPath),
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (_errorMessage != null) ...[
                      const SizedBox(height: 16),
                      Text(
                        _errorMessage!,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    ],
                    const SizedBox(height: 16),
                    if (_loading)
                      const Center(
                        child: Padding(
                          padding: EdgeInsets.all(24),
                          child: CircularProgressIndicator(),
                        ),
                      )
                    else if (_entries.isEmpty)
                      Padding(
                        padding: const EdgeInsets.all(18),
                        child: Text(context.tr('这个目录下没有可显示的文件或子目录。')),
                      ),
                  ],
                ),
              ),
            ),
            // 目录返回数量受服务端约束；这里只创建视口附近的行。
            if (!_loading && _entries.isNotEmpty)
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                sliver: SliverList.separated(
                  itemCount: _entries.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (context, index) {
                    final entry = _entries[index];
                    return ListTile(
                      onTap: entry.isDirectory ? () => _openEntry(entry) : null,
                      leading: Icon(
                        entry.isDirectory
                            ? Icons.folder
                            : Icons.insert_drive_file,
                      ),
                      title: Text(
                        entry.name,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      subtitle: Text(
                        entry.path,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: entry.isDirectory
                          ? const Icon(Icons.chevron_right)
                          : null,
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}
