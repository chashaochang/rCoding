import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/services/session_terminal_snapshot.dart';

void main() {
  test('session-finished 与 session-status 都能提取完整会话快照', () {
    for (final type in ['session-finished', 'session-status']) {
      final snapshot = sessionSnapshotFromEvent(
        GatewayEvent(
          type: type,
          sessionId: 'session-terminal',
          timestamp: '2026-09-30T08:00:02.000Z',
          payload: const {
            'session': {
              'id': 'session-terminal',
              'provider': 'codex',
              'title': '终态测试',
              'workspacePath': '/data/project',
              'status': 'completed',
              'command': 'codex',
              'args': <String>[],
              'prompt': '测试',
              'createdAt': '2026-09-30T08:00:00.000Z',
              'lastUpdatedAt': '2026-09-30T08:00:02.000Z',
            },
          },
        ),
      );

      expect(snapshot?.id, 'session-terminal');
      expect(snapshot?.status, 'completed');
    }
  });

  test('正文事件、缺少 session 或会话 ID 不一致时不生成快照', () {
    expect(
      sessionSnapshotFromEvent(
        const GatewayEvent(
          type: 'session-output',
          sessionId: 'session-terminal',
          timestamp: '2026-09-30T08:00:02.000Z',
          payload: {'session': <String, dynamic>{}},
        ),
      ),
      isNull,
    );
    expect(
      sessionSnapshotFromEvent(
        const GatewayEvent(
          type: 'session-finished',
          sessionId: 'session-terminal',
          timestamp: '2026-09-30T08:00:02.000Z',
          payload: {'status': 'completed'},
        ),
      ),
      isNull,
    );
    expect(
      sessionSnapshotFromEvent(
        const GatewayEvent(
          type: 'session-finished',
          sessionId: 'session-terminal',
          timestamp: '2026-09-30T08:00:02.000Z',
          payload: {
            'session': {
              'id': 'other-session',
              'provider': 'codex',
              'title': '错误会话',
              'workspacePath': '/data/project',
              'status': 'completed',
              'command': 'codex',
              'args': <String>[],
              'prompt': '测试',
              'createdAt': '2026-09-30T08:00:00.000Z',
              'lastUpdatedAt': '2026-09-30T08:00:02.000Z',
            },
          },
        ),
      ),
      isNull,
    );
  });
}
