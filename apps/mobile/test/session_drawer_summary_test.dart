import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_drawer_summary.dart';

void main() {
  test('会话 Drawer 汇总排除隐藏会话并保持状态互斥', () {
    final summary = buildSessionDrawerSummary([
      _session(id: 'waiting', status: 'waiting-approval'),
      _session(id: 'running', status: 'running'),
      _session(id: 'starting', status: 'starting'),
      _session(id: 'resumable', status: 'completed', canResume: true),
      _session(id: 'history', status: 'completed'),
      _session(
        id: 'hidden-running',
        status: 'running',
        hiddenAt: '2026-08-24T10:00:00.000Z',
      ),
    ]);

    expect(summary.visibleCount, 5);
    expect(summary.waitingApprovalCount, 1);
    expect(summary.runningCount, 2);
    expect(summary.resumableCount, 1);
    expect(summary.historyOnlyCount, 1);
  });

  test('1000 个混合状态会话只返回固定大小的准确汇总', () {
    final sessions = List.generate(1000, (index) {
      switch (index % 5) {
        case 0:
          return _session(id: '$index', status: 'waiting-approval');
        case 1:
          return _session(id: '$index', status: 'running');
        case 2:
          return _session(id: '$index', status: 'starting');
        case 3:
          return _session(id: '$index', status: 'completed', canResume: true);
        default:
          return _session(id: '$index', status: 'completed');
      }
    });

    final summary = buildSessionDrawerSummary(sessions);

    expect(summary.visibleCount, 1000);
    expect(summary.waitingApprovalCount, 200);
    expect(summary.runningCount, 400);
    expect(summary.resumableCount, 200);
    expect(summary.historyOnlyCount, 200);
  });
}

RemoteSessionModel _session({
  required String id,
  required String status,
  bool canResume = false,
  String? hiddenAt,
}) {
  return RemoteSessionModel(
    id: id,
    provider: 'codex',
    title: id,
    workspacePath: '/data/project',
    status: status,
    command: 'codex',
    args: const [],
    prompt: id,
    createdAt: '2026-08-24T08:00:00.000Z',
    lastUpdatedAt: '2026-08-24T08:00:00.000Z',
    canResume: canResume,
    hiddenAt: hiddenAt,
  );
}
