import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_history.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_status.dart';
import 'package:remote_vibecoding_mobile/widgets/workspace_git_panel.dart';
import 'support/workspace_git_fixtures.dart'
    show GitTestApi, gitTestConfig, gitTestFiles, gitTestHistory;

const _historyKey = ValueKey('workspace-git-history-list');
const _filesKey = ValueKey('workspace-git-files-list');

Widget _screen(GitTestApi api, {bool active = true, int version = 0}) =>
    MaterialApp(
      home: Scaffold(
        body: WorkspaceGitPanel(
          config: gitTestConfig,
          workspacePath: '/workspace',
          gatewayApi: api,
          active: active,
          refreshVersion: version,
        ),
      ),
    );

ScrollController _scroll(WidgetTester tester, Key key) =>
    tester.widget<ListView>(find.byKey(key)).controller!;
int _rows(WidgetTester tester, Key key) =>
    (tester.widget<ListView>(find.byKey(key)).childrenDelegate
            as SliverChildBuilderDelegate)
        .childCount!;

void main() {
  test('Git快照最多50条，未知字段不伪造计数，特殊路径保留', () {
    final json = gitTestFiles();
    json['entries'] = [
      for (var i = 0; i < 70; i++) {'path': 'file$i.txt'},
    ];
    final page = WorkspaceGitStatusModel.fromJson(json);
    expect(page.entries.length, 50);
    expect(page.readEntryCount, 100);
    final missing = WorkspaceGitStatusModel.fromJson({
      'state': 'repository',
      'entries': [
        {
          'path': 'space\nname.txt',
          'originalPath': 'old name',
          'indexStatus': 'R',
        },
      ],
    });
    expect(missing.staged, isNull);
    expect(missing.entries.single.path, 'space\nname.txt');
    expect(missing.entries.single.originalPath, 'old name');
    expect(
      () => WorkspaceGitStatusModel.fromJson({'state': 'unknown'}),
      throwsFormatException,
    );
    expect(
      WorkspaceGitHistoryPage.fromJson(gitTestHistory(count: 100)).entries,
      hasLength(20),
    );
  });

  testWidgets('仅激活时加载，默认首10条提交，不出现翻页按钮或自动连读', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api, active: false));
    await tester.pumpAndSettle();
    expect(api.offsets, isEmpty);
    expect(api.historyCalls, isEmpty);
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    expect(api.historyCalls, [(cursor: null, limit: 10)]);
    expect(api.offsets, [0]);
    expect(find.text('main'), findsOneWidget);
    expect(find.text('优化 Git 列表与提交记录 0'), findsOneWidget);
    expect(_rows(tester, _historyKey), 11);
    expect(find.text('上一页'), findsNothing);
    expect(find.text('下一页'), findsNothing);
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    expect(api.historyCalls, hasLength(1));
  });

  testWidgets('上滑追加20条，不跳顶，列表惰性构建，隐藏文件页不追加', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    await tester.drag(find.byKey(_historyKey), const Offset(0, -1100));
    await tester.pumpAndSettle();
    expect(api.historyCalls, [
      (cursor: null, limit: 10),
      (cursor: 'next', limit: 20),
    ]);
    expect(_rows(tester, _historyKey), 31);
    expect(_scroll(tester, _historyKey).offset, greaterThan(0));
    expect(api.offsets, [0]);
    expect(
      find.textContaining('优化 Git 列表与提交记录 ').evaluate().length,
      lessThan(20),
    );
    _scroll(tester, _historyKey).jumpTo(0);
    await tester.pumpAndSettle();
    expect(find.text('优化 Git 列表与提交记录 0'), findsOneWidget);
    expect(api.historyCalls, hasLength(2));
  });

  testWidgets('两种列表分别保留位置，文件连续加载而非替换', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    await tester.drag(find.byKey(_historyKey), const Offset(0, -300));
    await tester.pumpAndSettle();
    final historyOffset = _scroll(tester, _historyKey).offset;
    await tester.tap(find.text('文件变更'));
    await tester.pumpAndSettle();
    expect(find.text('file0.dart'), findsOneWidget);
    expect(find.text('未跟踪').evaluate().length, greaterThan(1));
    await tester.drag(find.byKey(_filesKey), const Offset(0, -400));
    await tester.pumpAndSettle();
    final filesOffset = _scroll(tester, _filesKey).offset;
    await tester.tap(find.text('提交记录'));
    await tester.pumpAndSettle();
    expect(_scroll(tester, _historyKey).offset, historyOffset);
    await tester.tap(find.text('文件变更'));
    await tester.pumpAndSettle();
    expect(_scroll(tester, _filesKey).offset, filesOffset);
    await tester.drag(find.byKey(_filesKey), const Offset(0, -8000));
    await tester.pumpAndSettle();
    expect(api.offsets, [0, 50]);
    expect(_rows(tester, _filesKey), 101);
    expect(_scroll(tester, _filesKey).offset, greaterThan(0));
    _scroll(tester, _filesKey).jumpTo(0);
    await tester.pumpAndSettle();
    expect(find.text('file0.dart'), findsOneWidget);
  });

  testWidgets('追加失败保留已有记录与位置，只在手动重试时再请求', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    api.failHistory = true;
    await tester.drag(find.byKey(_historyKey), const Offset(0, -1800));
    await tester.pumpAndSettle();
    expect(_rows(tester, _historyKey), 11);
    expect(find.text('连接失败'), findsOneWidget);
    expect(_scroll(tester, _historyKey).offset, greaterThan(0));
    await tester.drag(find.byKey(_historyKey), const Offset(0, -300));
    await tester.pumpAndSettle();
    expect(api.historyCalls, hasLength(2));
    api.failHistory = false;
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    expect(_rows(tester, _historyKey), 31);
    expect(api.historyCalls, hasLength(3));
    expect(_scroll(tester, _historyKey).offset, greaterThan(0));
  });

  testWidgets('刷新失败保留旧记录和位置，成功刷新从首屏重新开始', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    await tester.drag(find.byKey(_historyKey), const Offset(0, -250));
    await tester.pumpAndSettle();
    final offset = _scroll(tester, _historyKey).offset;
    api.failHistory = api.failStatus = true;
    await tester.pumpWidget(_screen(api, version: 1));
    await tester.pumpAndSettle();
    expect(find.text('main'), findsOneWidget);
    expect(find.text('刷新失败，当前显示上次读取的数据。'), findsOneWidget);
    expect(_scroll(tester, _historyKey).offset, offset);
    expect(api.offsets, [0, 0]);
    api.failHistory = api.failStatus = false;
    await tester.pumpWidget(_screen(api, version: 2));
    await tester.pumpAndSettle();
    expect(_scroll(tester, _historyKey).offset, 0);
    expect(_rows(tester, _historyKey), 11);
  });

  testWidgets('离开Git页后即使有滚动通知也不追加', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    await tester.pumpWidget(_screen(api, active: false));
    await tester.drag(find.byKey(_historyKey), const Offset(0, -1800));
    await tester.pumpAndSettle();
    expect(api.historyCalls, hasLength(1));
    expect(api.offsets, [0]);
  });

  testWidgets('短列表首屏不连读，但在底部上滑仍可加载', (tester) async {
    final api = _ShortGitApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    expect(api.historyCalls, hasLength(1));
    expect(_rows(tester, _historyKey), 3);
    await tester.drag(find.byKey(_historyKey), const Offset(0, -250));
    await tester.pumpAndSettle();
    expect(api.historyCalls, hasLength(2));
    expect(_rows(tester, _historyKey), 4);
    expect(find.text('已显示全部提交'), findsOneWidget);
  });

  testWidgets('真实下拉刷新回到首10条，旧追加记录不保留', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    await tester.drag(find.byKey(_historyKey), const Offset(0, -1100));
    await tester.pumpAndSettle();
    expect(_rows(tester, _historyKey), 31);
    _scroll(tester, _historyKey).jumpTo(0);
    await tester.pumpAndSettle();
    await tester.drag(find.byKey(_historyKey), const Offset(0, 450));
    await tester.pumpAndSettle();
    expect(api.historyCalls.where((call) => call.cursor == null), hasLength(2));
    expect(_rows(tester, _historyKey), 11);
    expect(_scroll(tester, _historyKey).offset, 0);
  });

  testWidgets('追加仍在加载时多次上滑不重复请求，并显示底部加载状态', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    final pending = Completer<WorkspaceGitHistoryPage>();
    api.pendingHistory = pending;
    await tester.drag(find.byKey(_historyKey), const Offset(0, -1800));
    await tester.pump();
    expect(find.text('正在加载更多'), findsOneWidget);
    await tester.drag(find.byKey(_historyKey), const Offset(0, -250));
    await tester.pump();
    expect(api.historyCalls, hasLength(2));
    pending.complete(
      WorkspaceGitHistoryPage.fromJson(
        gitTestHistory(start: 10, count: 20, cursor: null),
      ),
    );
    await tester.pumpAndSettle();
    expect(_rows(tester, _historyKey), 31);
  });

  testWidgets('文件快照变化不拼接，底部提示下拉刷新且位置保持', (tester) async {
    final api = GitTestApi();
    await tester.pumpWidget(_screen(api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('文件变更'));
    await tester.pumpAndSettle();
    api.fileSnapshot = 'b';
    await tester.drag(find.byKey(_filesKey), const Offset(0, -8000));
    await tester.pumpAndSettle();
    expect(_rows(tester, _filesKey), 51);
    expect(find.text('文件状态已更新，请下拉刷新。'), findsOneWidget);
    expect(_scroll(tester, _filesKey).offset, greaterThan(0));
    await tester.drag(find.byKey(_filesKey), const Offset(0, -200));
    await tester.pumpAndSettle();
    expect(api.offsets, [0, 50]);
  });

  for (final repository in [true, false]) {
    testWidgets('空提交/干净文件与非仓库分别显示准确状态 $repository', (tester) async {
      await tester.pumpWidget(_screen(_EmptyGitApi(repository)));
      await tester.pumpAndSettle();
      expect(
        find.text(repository ? '仓库暂无提交记录。' : '该工作区不是可访问的 Git 仓库。'),
        findsOneWidget,
      );
      await tester.tap(find.text('文件变更'));
      await tester.pumpAndSettle();
      expect(
        find.text(repository ? '当前没有文件变化。' : '该工作区不是可访问的 Git 仓库。'),
        findsOneWidget,
      );
    });
  }
}

class _EmptyGitApi extends GitTestApi {
  _EmptyGitApi(this.repository);
  final bool repository;
  @override
  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async => WorkspaceGitHistoryPage.fromJson({
    'state': repository ? 'repository' : 'not-repository',
    'entries': [],
  });
  @override
  Future<WorkspaceGitStatusModel> fetchWorkspaceGitStatus(
    AuthConfig config, {
    required String workspacePath,
    int offset = 0,
    int limit = 50,
  }) async => WorkspaceGitStatusModel.fromJson({
    'state': repository ? 'repository' : 'not-repository',
    'entries': [],
    'branch': 'main',
    'counts': {'staged': 0, 'unstaged': 0, 'untracked': 0},
  });
}

class _ShortGitApi extends GitTestApi {
  @override
  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async {
    historyCalls.add((cursor: cursor, limit: limit));
    return WorkspaceGitHistoryPage.fromJson(
      gitTestHistory(
        start: cursor == null ? 0 : 2,
        count: cursor == null ? 2 : 1,
        cursor: cursor == null ? 'next' : null,
      ),
    );
  }
}
