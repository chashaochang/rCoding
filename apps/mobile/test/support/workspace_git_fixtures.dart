import 'dart:async';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_history.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_status.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

const gitTestConfig = AuthConfig(
  baseUrl: 'http://gw',
  username: 'u',
  token: 't',
);
Map<String, dynamic> gitTestHistory({
  int start = 0,
  int count = 10,
  String? cursor = 'next',
  String head = 'a',
}) => {
  'state': 'repository',
  'snapshotHead': head.padLeft(40, '0'),
  'entries': [
    for (var i = start; i < start + count; i++)
      {
        'hash': i.toRadixString(16).padLeft(40, '0'),
        'shortHash': i.toRadixString(16).padLeft(7, '0'),
        'subject': '优化 Git 列表与提交记录 $i',
        'author': '测试作者',
        'committedAt': '2026-10-07T01:00:00Z',
      },
  ],
  'hasMore': cursor != null,
  'nextCursor': cursor,
  'truncated': false,
  'sampledAt': '2026-10-07T01:00:00Z',
};
Map<String, dynamic> gitTestFiles({
  int offset = 0,
  String snapshot = 'a',
  bool more = true,
}) => {
  'state': 'repository',
  'snapshotId': snapshot * 64,
  'repositoryRoot': '/workspace',
  'branch': 'main',
  'counts': {'staged': 1, 'unstaged': 2, 'untracked': 3},
  'entries': [
    for (var i = offset; i < offset + 50; i++)
      {'path': 'lib/file$i.dart', 'indexStatus': '?', 'worktreeStatus': '?'},
  ],
  'offset': offset,
  'hasMore': more,
  'nextOffset': more ? offset + 50 : null,
  'readEntryCount': 100,
  'sampledAt': '2026-10-07T01:00:00Z',
};

class GitTestApi extends GatewayApi {
  final historyCalls = <({String? cursor, int limit})>[];
  final offsets = <int>[];
  bool failHistory = false;
  bool failStatus = false;
  String fileSnapshot = 'a';
  Completer<WorkspaceGitHistoryPage>? pendingHistory;
  @override
  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async {
    historyCalls.add((cursor: cursor, limit: limit));
    if (pendingHistory != null) return pendingHistory!.future;
    if (failHistory) throw Exception('连接失败');
    return WorkspaceGitHistoryPage.fromJson(
      gitTestHistory(
        start: cursor == null ? 0 : 10,
        count: cursor == null ? 10 : 20,
        cursor: cursor == null ? 'next' : null,
      ),
    );
  }

  @override
  Future<WorkspaceGitStatusModel> fetchWorkspaceGitStatus(
    AuthConfig config, {
    required String workspacePath,
    int offset = 0,
    int limit = 50,
  }) async {
    offsets.add(offset);
    if (failStatus) throw Exception('连接失败');
    return WorkspaceGitStatusModel.fromJson(
      gitTestFiles(offset: offset, snapshot: fileSnapshot, more: offset == 0),
    );
  }
}
