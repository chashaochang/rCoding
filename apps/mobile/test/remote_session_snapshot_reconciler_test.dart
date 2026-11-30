import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/remote_session_snapshot_reconciler.dart';

void main() {
  test('较旧运行态不能覆盖较新的完成态', () {
    final current = _session(
      status: 'completed',
      updatedAt: '2026-09-27T01:00:02.000Z',
      lastTurnFinishedAt: '2026-09-27T01:00:02.000Z',
    );
    final incoming = _session(
      status: 'running',
      updatedAt: '2026-09-27T01:00:01.000Z',
      activeTurnId: 'turn-old',
      lastTurnStartedAt: '2026-09-27T01:00:00.000Z',
    );

    expect(reconcileRemoteSessionSnapshot(current, incoming), same(current));
  });

  test('同一更新时间下终态不能倒退到无法证明为新一轮的运行态', () {
    final current = _session(
      status: 'completed',
      updatedAt: '2026-09-27T01:00:02.000Z',
      lastTurnFinishedAt: '2026-09-27T01:00:02.000Z',
    );
    final incoming = _session(
      status: 'running',
      updatedAt: '2026-09-27T01:00:02.000Z',
      activeTurnId: 'turn-old',
      lastTurnStartedAt: '2026-09-27T01:00:00.000Z',
    );

    expect(reconcileRemoteSessionSnapshot(current, incoming), same(current));
  });

  test('更新时间更晚且带新活动轮次时允许从终态进入运行态', () {
    final current = _session(
      status: 'completed',
      updatedAt: '2026-09-27T01:00:02.000Z',
      lastTurnFinishedAt: '2026-09-27T01:00:02.000Z',
    );
    final incoming = _session(
      status: 'running',
      updatedAt: '2026-09-27T01:00:03.000Z',
      activeTurnId: 'turn-new',
      lastTurnStartedAt: '2026-09-27T01:00:03.000Z',
    );

    expect(reconcileRemoteSessionSnapshot(current, incoming), same(incoming));
  });

  test('较新的普通配置快照仍可覆盖当前值', () {
    final current = _session(
      status: 'completed',
      updatedAt: '2026-09-27T01:00:02.000Z',
      title: '旧标题',
    );
    final incoming = _session(
      status: 'completed',
      updatedAt: '2026-09-27T01:00:03.000Z',
      title: '新标题',
    );

    final result = reconcileRemoteSessionSnapshot(current, incoming);
    expect(result, same(incoming));
    expect(result.title, '新标题');
  });

  test('Gateway 校准同秒自动续轮后不会被旧快照保护拒绝', () {
    final current = _session(
      status: 'completed',
      updatedAt: '2026-10-02T02:05:20.963Z',
      lastTurnFinishedAt: '2026-10-02T02:05:20.963Z',
    );
    final incoming = _session(
      status: 'running',
      updatedAt: '2026-10-02T02:05:20.977Z',
      activeTurnId: 'turn-auto-next',
      lastTurnStartedAt: '2026-10-02T02:05:20.963Z',
      lastTurnFinishedAt: '2026-10-02T02:05:20.963Z',
    );
    expect(reconcileRemoteSessionSnapshot(current, incoming), same(incoming));
  });
}

RemoteSessionModel _session({
  required String status,
  required String updatedAt,
  String title = '会话',
  String? activeTurnId,
  String? lastTurnStartedAt,
  String? lastTurnFinishedAt,
}) {
  return RemoteSessionModel(
    id: 'session-a',
    provider: 'codex',
    title: title,
    workspacePath: '/data/project',
    status: status,
    command: 'codex',
    args: const [],
    prompt: '测试',
    createdAt: '2026-09-27T00:00:00.000Z',
    lastUpdatedAt: updatedAt,
    activeTurnId: activeTurnId,
    lastTurnStartedAt: lastTurnStartedAt,
    lastTurnFinishedAt: lastTurnFinishedAt,
  );
}
