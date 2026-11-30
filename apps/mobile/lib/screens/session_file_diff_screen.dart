import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/session_change.dart';
import '../models/workspace_file_reference.dart';
import '../services/gateway_api.dart';
import '../widgets/app_dialog.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../widgets/app_toast.dart';
import '../widgets/code_document_view.dart';

class SessionFileDiffScreen extends StatefulWidget {
  const SessionFileDiffScreen({
    super.key,
    required this.config,
    required this.sessionId,
    required this.workspacePath,
    required this.file,
    this.gatewayApi = const GatewayApi(),
  });
  final AuthConfig config;
  final String sessionId;
  final String workspacePath;
  final SessionChangedFileModel file;
  final GatewayApi gatewayApi;

  @override
  State<SessionFileDiffScreen> createState() => _SessionFileDiffScreenState();
}

class _SessionFileDiffScreenState extends State<SessionFileDiffScreen>
    with SingleTickerProviderStateMixin {
  late final _tabs = TabController(length: 2, vsync: this);
  bool _loadingDiff = false;
  bool _loadingCode = false;
  String? _diffError;
  String? _codeError;
  String _diff = '';
  String? _code;
  int? _nextCursor;
  bool _diffLoaded = false;
  bool _codeRequested = false;

  @override
  void initState() {
    super.initState();
    _tabs.addListener(_onTabChanged);
    if (!widget.file.hasLargeDiff) _loadDiff();
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  void _onTabChanged() {
    setState(() {});
    if (_tabs.index == 1 && !_codeRequested) _loadCode();
  }

  String _relativePath() {
    // Agent 可能回传主机绝对路径；按主机路径风格转换，不能按手机 OS 处理。
    final pathContext = p.Context(
      style: RegExp(r'^[A-Za-z]:[\\/]|^\\\\').hasMatch(widget.workspacePath)
          ? p.Style.windows
          : p.Style.posix,
    );
    final path = pathContext.isAbsolute(widget.file.path)
        ? pathContext.relative(widget.file.path, from: widget.workspacePath)
        : pathContext.normalize(widget.file.path);
    if (path == '..' ||
        path.startsWith('../') ||
        path.startsWith('..\\') ||
        pathContext.isAbsolute(path)) {
      throw Exception(context.tr('文件不在当前工作区内'));
    }
    return path.replaceAll('\\', '/');
  }

  Future<void> _loadCode() async {
    if (_loadingCode) return;
    setState(() {
      _codeRequested = true;
      _loadingCode = true;
      _codeError = null;
    });
    try {
      final document = await widget.gatewayApi.fetchSessionTextFile(
        widget.config,
        sessionId: widget.sessionId,
        path: _relativePath(),
      );
      if (mounted) setState(() => _code = document.markdown);
    } catch (error) {
      if (mounted) setState(() => _codeError = _errorText(error));
    } finally {
      if (mounted) setState(() => _loadingCode = false);
    }
  }

  Future<void> _loadDiff({int cursor = 0}) async {
    if (_loadingDiff) return;
    setState(() {
      _loadingDiff = true;
      _diffError = null;
    });
    try {
      final chunk = await widget.gatewayApi.fetchSessionFileDiff(
        widget.config,
        widget.sessionId,
        path: widget.file.path,
        cursor: cursor,
      );
      if (!mounted) return;
      setState(() {
        _diffLoaded = true;
        _diff = cursor == 0 || _diff.isEmpty
            ? chunk.diff
            : '$_diff\n${chunk.diff}';
        // 无进展的游标不能无限重试同一段内容。
        _nextCursor = chunk.nextCursor != null && chunk.nextCursor! > cursor
            ? chunk.nextCursor
            : null;
      });
    } catch (error) {
      if (mounted) setState(() => _diffError = _errorText(error));
    } finally {
      if (mounted) setState(() => _loadingDiff = false);
    }
  }

  String _errorText(Object error) =>
      error.toString().replaceFirst('Exception: ', '');

  Future<void> _copyPath() async {
    await Clipboard.setData(ClipboardData(text: widget.file.path));
    if (mounted) AppToast.showSuccess(context, context.tr('已复制路径'));
  }

  void _referenceFile() {
    try {
      Navigator.of(context).pop(
        WorkspaceFileReferenceModel(
          name: widget.file.path.replaceAll('\\', '/').split('/').last,
          path: _relativePath(),
          size: 0,
          modifiedAt: widget.file.updatedAt?.toIso8601String(),
        ),
      );
    } catch (error) {
      _showError(_errorText(error));
    }
  }

  void _showError(String error) {
    showDialog<void>(
      context: context,
      builder: (context) => AppDialog(
        title: Text(context.tr('无法读取文件')),
        content: SelectableText(error),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(context.tr('关闭')),
          ),
        ],
      ),
    );
  }

  Widget _status(
    String title, {
    String? error,
    String? action,
    VoidCallback? onAction,
  }) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(context.tr(title), textAlign: TextAlign.center),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              alignment: WrapAlignment.center,
              children: [
                if (error != null)
                  TextButton(
                    onPressed: () => _showError(error),
                    child: Text(context.tr('查看详情')),
                  ),
                if (onAction != null)
                  FilledButton.tonal(
                    onPressed: onAction,
                    child: Text(context.tr(action ?? '重试')),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _diffView() {
    if (!_diffLoaded) {
      if (_loadingDiff) return const Center(child: CircularProgressIndicator());
      if (_diffError != null) {
        return _status('差异加载失败', error: _diffError, onAction: _loadDiff);
      }
      return _status('差异较大，可分段阅读', action: '加载差异', onAction: _loadDiff);
    }
    return Column(
      children: [
        if (_diffError != null)
          TextButton(
            onPressed: () => _showError(_diffError!),
            child: Text(context.tr('加载失败，查看详情')),
          ),
        Expanded(
          child: CodeDocumentView(
            key: const ValueKey('diff-reader'),
            content: _diff,
            path: widget.file.path,
            isDiff: true,
          ),
        ),
        if (_nextCursor != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
            child: TextButton.icon(
              onPressed: _loadingDiff
                  ? null
                  : () => _loadDiff(cursor: _nextCursor!),
              icon: const Icon(Icons.expand_more_rounded),
              label: Text(context.tr(_loadingDiff ? '加载中' : '加载更多差异')),
            ),
          ),
      ],
    );
  }

  Widget _codeView() {
    if (_loadingCode && _code == null) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_codeError != null) {
      return _status(
        '当前文件暂时无法读取，可切回差异查看改动',
        error: _codeError,
        onAction: _loadCode,
      );
    }
    if (_code == null) return const SizedBox.shrink();
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: Align(
            alignment: Alignment.centerLeft,
            child: Text(
              context.tr('工作区当前文件'),
              style: Theme.of(context).textTheme.labelSmall,
            ),
          ),
        ),
        if (_loadingCode) const LinearProgressIndicator(minHeight: 2),
        Expanded(
          child: CodeDocumentView(
            key: const ValueKey('current-code-reader'),
            content: _code!,
            path: widget.file.path,
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final status = switch (widget.file.status) {
      'added' => '新增',
      'deleted' => '删除',
      'renamed' => '重命名',
      'modified' => '修改',
      _ => '变更',
    };
    final loading = _tabs.index == 0 ? _loadingDiff : _loadingCode;
    return AppFloatingScaffold(
      appBar: AppFloatingAppBar(
        title: Text(
          context.trCompact('文件改动'),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          IconButton(
            onPressed: loading
                ? null
                : () {
                    if (_tabs.index == 0) {
                      _loadDiff();
                    } else {
                      _loadCode();
                    }
                  },
            icon: const Icon(Icons.refresh_rounded),
            tooltip: context.tr('刷新'),
          ),
          PopupMenuButton<String>(
            tooltip: context.tr('更多'),
            onSelected: (value) {
              if (value == 'copy') {
                _copyPath();
              } else {
                _referenceFile();
              }
            },
            itemBuilder: (context) => [
              PopupMenuItem(value: 'copy', child: Text(context.tr('复制路径'))),
              PopupMenuItem(
                value: 'reference',
                child: Text(context.tr('引用此文件追问')),
              ),
            ],
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 6, 16, 4),
              child: Text(
                widget.file.path,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.titleSmall,
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Text(
                '${context.tr(status)}  +${widget.file.insertions}  −${widget.file.deletions}',
                style: Theme.of(context).textTheme.labelSmall,
              ),
            ),
            TabBar(
              controller: _tabs,
              dividerHeight: 0,
              tabs: [
                Tab(text: context.tr('差异')),
                Tab(text: context.trCompact('当前代码')),
              ],
            ),
            Expanded(
              child: IndexedStack(
                index: _tabs.index,
                children: [_diffView(), _codeView()],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
