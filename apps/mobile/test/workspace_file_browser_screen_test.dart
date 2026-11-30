import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/directory_entry.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_status.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_history.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_file_browser_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'support/code_reader_test_support.dart';

void main() {
  testWidgets('文件浏览页新增只读Git，切换后才请求且重复切换复用快照', (tester) async {
    final api = _FakeWorkspaceFileGatewayApi();
    await tester.pumpWidget(
      MaterialApp(
        home: WorkspaceFileBrowserScreen(
          config: _config,
          sessionId: 'session-1',
          workspacePath: '/workspace',
          gatewayApi: api,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(api.gitReads, 0);
    await tester.tap(find.text('Git'));
    await tester.pumpAndSettle();
    expect(api.gitReads, 1);
    expect(find.text('main'), findsOneWidget);
    await tester.tap(find.widgetWithText(Tab, '文件'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Git'));
    await tester.pumpAndSettle();
    expect(api.gitReads, 1);
    await tester.tap(find.byTooltip('刷新'));
    await tester.pumpAndSettle();
    expect(api.gitReads, 2);
  });
  testWidgets('文件页可以查看代码文件并保持紧凑条目', (tester) async {
    final gatewayApi = _FakeWorkspaceFileGatewayApi();

    await tester.pumpWidget(
      MaterialApp(
        home: WorkspaceFileBrowserScreen(
          config: _config,
          sessionId: 'session-1',
          workspacePath: '/workspace',
          gatewayApi: gatewayApi,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('app.dart'), findsOneWidget);
    expect(find.text('文件可直接查看，也可引用给会话。'), findsOneWidget);

    final tileBox = tester.renderObject<RenderBox>(
      find.ancestor(of: find.text('app.dart'), matching: find.byType(ListTile)),
    );
    expect(tileBox.size.height, lessThan(72));

    await tester.tap(find.text('app.dart'));
    await tester.pumpAndSettle();
    expect(find.text('查看'), findsOneWidget);

    await tester.tap(find.text('查看'));
    await settleCodeReader(tester);

    expect(gatewayApi.openedPath, 'lib/app.dart');
    expect(find.text('app.dart'), findsOneWidget);
    expect(find.text('void main() {}'), findsOneWidget);
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

class _FakeWorkspaceFileGatewayApi extends GatewayApi {
  _FakeWorkspaceFileGatewayApi();

  String? openedPath;
  int gitReads = 0;

  @override
  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async => WorkspaceGitHistoryPage.fromJson({
    'state': 'repository',
    'entries': <Map<String, dynamic>>[],
  });

  @override
  Future<WorkspaceGitStatusModel> fetchWorkspaceGitStatus(
    AuthConfig config, {
    required String workspacePath,
    int offset = 0,
    int limit = 50,
  }) async {
    gitReads++;
    return WorkspaceGitStatusModel.fromJson({
      'state': 'repository',
      'branch': 'main',
      'offset': 0,
      'entries': <Map<String, dynamic>>[],
      'counts': {'staged': 0, 'unstaged': 0, 'untracked': 0},
    });
  }

  @override
  Future<SessionChangesSummaryModel> fetchSessionChanges(
    AuthConfig config,
    String sessionId,
  ) async {
    return SessionChangesSummaryModel.empty();
  }

  @override
  Future<({List<DirectoryEntryModel> entries, String? parentPath, String path})>
  listWorkspaceDirectory(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
  }) async {
    return (
      path: '',
      parentPath: null,
      entries: const [
        DirectoryEntryModel(
          name: 'lib',
          path: 'lib',
          type: 'directory',
          size: null,
          modifiedAt: '2026-06-26T00:00:00.000Z',
        ),
        DirectoryEntryModel(
          name: 'app.dart',
          path: 'lib/app.dart',
          type: 'file',
          size: 14,
          modifiedAt: '2026-06-26T00:00:00.000Z',
        ),
      ],
    );
  }

  @override
  Future<RemoteDocumentModel> fetchWorkspaceFile(
    AuthConfig config, {
    required String workspacePath,
    required String path,
  }) async {
    openedPath = path;
    return const RemoteDocumentModel(
      title: 'app',
      markdown: 'void main() {}',
      sourceUrl: 'workspace://lib/app.dart',
    );
  }
}
