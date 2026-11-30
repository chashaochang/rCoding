import 'dart:async';
import 'package:flutter/foundation.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/workspace_git_history.dart';
import '../models/workspace_git_status.dart';
import 'gateway_api.dart';

/// 两种分页与刷新互不混淆，迟到结果不能跨账号/工作区，也不能覆盖新一轮刷新。
class WorkspaceGitController extends ChangeNotifier {
  WorkspaceGitController(this.api);
  final GatewayApi api;
  AuthConfig? _config;
  String _workspace = '';
  bool _active = false;
  bool _disposed = false;
  int _generation = 0;
  Future<void>? _refreshing;
  Future<void>? _moreHistory;
  Future<void>? _moreFiles;
  WorkspaceGitStatusModel? status;
  WorkspaceGitHistoryPage? history;
  List<WorkspaceGitCommitModel> commits = [];
  List<WorkspaceGitEntryModel> files = [];
  String? historyError, filesError, historyMoreError, filesMoreError;
  bool historyLoading = false, filesLoading = false;
  bool get historyLoadingMore => _moreHistory != null;
  bool get filesLoadingMore => _moreFiles != null;

  void configure(AuthConfig config, String workspace, {required bool active}) {
    final old = _config;
    final changed =
        old == null ||
        _workspace != workspace ||
        old.baseUrl != config.baseUrl ||
        old.token != config.token ||
        old.username != config.username ||
        old.lanBaseUrl != config.lanBaseUrl ||
        old.connectionMode != config.connectionMode;
    _active = active;
    if (changed) {
      _generation++;
      _refreshing = _moreFiles = _moreHistory = null;
      status = null;
      history = null;
      commits = [];
      files = [];
      historyError = filesError = historyMoreError = filesMoreError = null;
      historyLoading = filesLoading = false;
    }
    _config = config;
    _workspace = workspace;
    if (_active &&
        (changed ||
            (status == null && history == null && historyError == null))) {
      unawaited(refresh());
    }
    if (changed) _emit();
  }

  void _emit() {
    if (!_disposed) notifyListeners();
  }

  bool _current(int generation) => !_disposed && generation == _generation;
  String _message(Object error) =>
      error.toString().replaceFirst('Exception: ', '');

  Future<void> refresh() {
    if (!_active || _disposed) return Future.value();
    if (_refreshing != null) return _refreshing!;
    final generation = ++_generation;
    _moreFiles = _moreHistory = null;
    historyLoading = filesLoading = true;
    historyError = filesError = historyMoreError = filesMoreError = null;
    final config = _config!;
    final workspace = _workspace;
    final future =
        Future.wait([
          _refreshFiles(config, workspace, generation),
          _refreshHistory(config, workspace, generation),
        ]).then<void>((_) {}).whenComplete(() {
          if (_current(generation)) {
            _refreshing = null;
            _emit();
          }
        });
    _refreshing = future;
    _emit();
    return future;
  }

  Future<void> _refreshFiles(
    AuthConfig config,
    String workspace,
    int generation,
  ) async {
    try {
      final page = await api.fetchWorkspaceGitStatus(
        config,
        workspacePath: workspace,
      );
      if (_current(generation)) {
        status = page;
        files = page.entries;
      }
    } catch (error) {
      if (_current(generation)) filesError = _message(error);
    } finally {
      if (_current(generation)) {
        filesLoading = false;
        _emit();
      }
    }
  }

  Future<void> _refreshHistory(
    AuthConfig config,
    String workspace,
    int generation,
  ) async {
    try {
      final page = await api.fetchWorkspaceGitHistory(
        config,
        workspacePath: workspace,
        limit: 10,
      );
      if (_current(generation)) {
        history = page;
        commits = page.entries;
      }
    } catch (error) {
      if (_current(generation)) historyError = _message(error);
    } finally {
      if (_current(generation)) {
        historyLoading = false;
        _emit();
      }
    }
  }

  Future<void> loadMoreHistory({bool retry = false}) {
    if (_moreHistory != null) return _moreHistory!;
    final cursor = history?.nextCursor;
    if (!_active ||
        _disposed ||
        _refreshing != null ||
        cursor == null ||
        commits.length >= 2000 ||
        (historyMoreError != null && !retry)) {
      return Future.value();
    }
    final generation = _generation;
    historyMoreError = null;
    final future = _appendHistory(cursor, generation).whenComplete(() {
      if (_current(generation)) {
        _moreHistory = null;
        _emit();
      }
    });
    _moreHistory = future;
    _emit();
    return future;
  }

  Future<void> _appendHistory(String cursor, int generation) async {
    try {
      final page = await api.fetchWorkspaceGitHistory(
        _config!,
        workspacePath: _workspace,
        cursor: cursor,
        limit: 20,
      );
      if (!_current(generation)) return;
      if (page.snapshotHead != history?.snapshotHead ||
          page.nextCursor == cursor) {
        throw Exception(AppText.current('提交记录已变化，请下拉刷新。'));
      }
      final known = commits.map((item) => item.hash).toSet();
      final additions = page.entries
          .where((item) => known.add(item.hash))
          .toList();
      if (additions.isEmpty && page.hasMore) {
        throw Exception(AppText.current('提交记录分页无效，请下拉刷新。'));
      }
      commits = [...commits, ...additions].take(2000).toList(growable: false);
      history = page;
    } catch (error) {
      if (_current(generation)) historyMoreError = _message(error);
    }
  }

  Future<void> loadMoreFiles({bool retry = false}) {
    if (_moreFiles != null) return _moreFiles!;
    final offset = status?.nextOffset;
    if (!_active ||
        _disposed ||
        _refreshing != null ||
        offset == null ||
        status?.hasMore != true ||
        files.length >= 2000 ||
        (filesMoreError != null && !retry)) {
      return Future.value();
    }
    final generation = _generation;
    filesMoreError = null;
    final future = _appendFiles(offset, generation).whenComplete(() {
      if (_current(generation)) {
        _moreFiles = null;
        _emit();
      }
    });
    _moreFiles = future;
    _emit();
    return future;
  }

  Future<void> _appendFiles(int offset, int generation) async {
    try {
      final page = await api.fetchWorkspaceGitStatus(
        _config!,
        workspacePath: _workspace,
        offset: offset,
      );
      if (!_current(generation)) return;
      if (page.snapshotId == null ||
          page.snapshotId != status?.snapshotId ||
          page.offset != offset ||
          page.repositoryRoot != status?.repositoryRoot) {
        throw Exception(AppText.current('文件状态已更新，请下拉刷新。'));
      }
      final known = files.map((item) => item.path).toSet();
      final additions = page.entries
          .where((item) => known.add(item.path))
          .toList();
      if (additions.isEmpty && page.hasMore) {
        throw Exception(AppText.current('文件状态已更新，请下拉刷新。'));
      }
      files = [...files, ...additions].take(2000).toList(growable: false);
      status = page;
    } catch (error) {
      if (_current(generation)) filesMoreError = _message(error);
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    super.dispose();
  }
}
