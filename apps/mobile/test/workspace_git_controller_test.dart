import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_history.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_status.dart';
import 'package:remote_vibecoding_mobile/services/workspace_git_controller.dart';
import 'support/workspace_git_fixtures.dart';

void main() {
  test('非法或超长hash不能截短成合法提交，没有有效HEAD不允许继续分页', () {
    final json = gitTestHistory();
    json['snapshotHead'] = 'a' * 1000;
    json['entries'] = [
      {'hash': 'a' * 1000},
      {'hash': 'a' * 64},
      {'hash': 'invalid'},
    ];
    json['sampledAt'] = 'x' * 1000;
    final page = WorkspaceGitHistoryPage.fromJson(json);
    expect(page.snapshotHead, isNull);
    expect(page.entries, hasLength(1));
    expect(page.hasMore, isFalse);
    expect(page.sampledAt, isNull);
  });

  test('无前进的文件偏移不会重复读取同一页', () async {
    final api = GitTestApi();
    final controller = WorkspaceGitController(api)
      ..configure(gitTestConfig, '/workspace', active: true);
    addTearDown(controller.dispose);
    await controller.refresh();
    controller.status = WorkspaceGitStatusModel.fromJson({
      ...gitTestFiles(),
      'nextOffset': 0,
    });
    await controller.loadMoreFiles();
    expect(api.offsets, [0]);
  });

  test('刷新开始后，旧追加的迟到结果不能混入新的第一页', () async {
    final api = GitTestApi();
    final controller = WorkspaceGitController(api)
      ..configure(gitTestConfig, '/workspace', active: true);
    addTearDown(controller.dispose);
    await controller.refresh();
    final pending = Completer<WorkspaceGitHistoryPage>();
    api.pendingHistory = pending;
    final oldAppend = controller.loadMoreHistory();
    api.pendingHistory = null;
    await controller.refresh();
    pending.complete(
      WorkspaceGitHistoryPage.fromJson(
        gitTestHistory(start: 10, count: 20, cursor: null),
      ),
    );
    await oldAppend;
    expect(controller.commits, hasLength(10));
    expect(controller.history?.nextCursor, 'next');
    expect(controller.historyMoreError, isNull);
    expect(controller.historyLoadingMore, isFalse);
  });

  test('历史内存最多2000条，到达上限后不再请求', () async {
    final api = _PagingGitApi();
    final controller = WorkspaceGitController(api)
      ..configure(gitTestConfig, '/workspace', active: true);
    addTearDown(controller.dispose);
    final watch = Stopwatch()..start();
    await controller.refresh();
    for (var i = 0; i < 130; i++) {
      await controller.loadMoreHistory();
    }
    watch.stop();
    expect(controller.commits, hasLength(2000));
    expect(
      controller.commits.map((item) => item.hash).toSet(),
      hasLength(2000),
    );
    expect(api.historyCalls, hasLength(101));
    debugPrint(
      '[workspace-git-app-performance] 2000 commits, 101 reads, mergeMs=${watch.elapsedMilliseconds}',
    );
  });

  test('激活时只读首10条，隐藏不请求，上滑追加20条且重复触发合并', () async {
    final api = GitTestApi();
    final controller = WorkspaceGitController(api);
    addTearDown(controller.dispose);
    controller.configure(gitTestConfig, '/workspace', active: false);
    expect(api.historyCalls, isEmpty);
    controller.configure(gitTestConfig, '/workspace', active: true);
    await controller.refresh();
    expect(api.historyCalls, [(cursor: null, limit: 10)]);
    expect(controller.commits.length, 10);
    await Future.wait([
      controller.loadMoreHistory(),
      controller.loadMoreHistory(),
    ]);
    expect(api.historyCalls.length, 2);
    expect(api.historyCalls.last, (cursor: 'next', limit: 20));
    expect(controller.commits.length, 30);
    expect(controller.history?.hasMore, isFalse);
    controller.configure(gitTestConfig, '/workspace', active: false);
    await controller.loadMoreHistory();
    expect(api.historyCalls.length, 2);
  });

  test('追加失败保留提交并暂停自动重试，手动重试成功；刷新失败仍显示旧数据', () async {
    final api = GitTestApi();
    final controller = WorkspaceGitController(api)
      ..configure(gitTestConfig, '/workspace', active: true);
    addTearDown(controller.dispose);
    await controller.refresh();
    api.failHistory = true;
    await controller.loadMoreHistory();
    expect(controller.commits.length, 10);
    expect(controller.historyMoreError, isNotNull);
    await controller.loadMoreHistory();
    expect(api.historyCalls.length, 2);
    api.failHistory = false;
    await controller.loadMoreHistory(retry: true);
    expect(controller.commits.length, 30);
    api.failHistory = true;
    await controller.refresh();
    expect(controller.commits.length, 30);
    expect(controller.historyError, isNotNull);
  });

  test('文件连续追加保留已有条目，不混合已变化的状态快照', () async {
    final api = GitTestApi();
    final controller = WorkspaceGitController(api)
      ..configure(gitTestConfig, '/workspace', active: true);
    addTearDown(controller.dispose);
    await controller.refresh();
    await controller.loadMoreFiles();
    expect(controller.files.length, 100);
    expect(controller.files.first.path, 'lib/file0.dart');
    await controller.refresh();
    api.fileSnapshot = 'b';
    await controller.loadMoreFiles();
    expect(controller.files.length, 50);
    expect(controller.filesMoreError, contains('下拉刷新'));
  });

  test('切换账号后不接收旧身份的迟到历史，也不显示旧文件', () async {
    final api = GitTestApi();
    api.pendingHistory = Completer<WorkspaceGitHistoryPage>();
    final controller = WorkspaceGitController(api)
      ..configure(gitTestConfig, '/workspace', active: true);
    addTearDown(controller.dispose);
    controller.configure(
      gitTestConfig.copyWith(token: 'new'),
      '/workspace',
      active: false,
    );
    api.pendingHistory!.complete(
      WorkspaceGitHistoryPage.fromJson(gitTestHistory()),
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.commits, isEmpty);
    expect(controller.files, isEmpty);
    expect(controller.history, isNull);
  });
}

class _PagingGitApi extends GitTestApi {
  @override
  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async {
    historyCalls.add((cursor: cursor, limit: limit));
    final start = int.tryParse(cursor ?? '') ?? 0;
    return WorkspaceGitHistoryPage.fromJson(
      gitTestHistory(start: start, count: limit, cursor: '${start + limit}'),
    );
  }
}
