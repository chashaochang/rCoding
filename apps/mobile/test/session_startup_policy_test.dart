import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_startup_policy.dart';

void main() {
  test('2 小时内恢复上次选中的会话', () {
    final now = DateTime.parse('2026-06-29T10:00:00Z');

    final selected = resolveStartupSelectedSessionId(
      sessions: [
        _session(id: 'newer', lastUpdatedAt: '2026-06-29T09:30:00Z'),
        _session(id: 'last', lastUpdatedAt: '2026-06-29T09:00:00Z'),
      ],
      cachedSelectedSessionId: 'last',
      lastInteractionAt: now.subtract(const Duration(minutes: 30)),
      now: now,
    );

    expect(selected, 'last');
  });

  test('超过 2 小时默认不恢复普通历史会话', () {
    final now = DateTime.parse('2026-06-29T10:00:00Z');

    final selected = resolveStartupSelectedSessionId(
      sessions: [_session(id: 'last', lastUpdatedAt: '2026-06-29T09:00:00Z')],
      cachedSelectedSessionId: 'last',
      lastInteractionAt: now.subtract(const Duration(hours: 2, minutes: 1)),
      now: now,
    );

    expect(selected, isNull);
  });

  test('活动或可继续会话超过 2 小时仍优先恢复', () {
    final now = DateTime.parse('2026-06-29T10:00:00Z');

    final selected = resolveStartupSelectedSessionId(
      sessions: [
        _session(
          id: 'resumable',
          lastUpdatedAt: '2026-06-29T08:00:00Z',
          canResume: true,
        ),
        _session(id: 'last', lastUpdatedAt: '2026-06-29T09:00:00Z'),
      ],
      cachedSelectedSessionId: 'last',
      lastInteractionAt: now.subtract(const Duration(hours: 8)),
      now: now,
    );

    expect(selected, 'resumable');
  });

  test('当前选中会话存在时优先保持用户选择', () {
    final now = DateTime.parse('2026-06-29T10:00:00Z');

    final selected = resolveStartupSelectedSessionId(
      sessions: [
        _session(
          id: 'resumable',
          lastUpdatedAt: '2026-06-29T09:30:00Z',
          canResume: true,
        ),
        _session(
          id: 'imported',
          lastUpdatedAt: '2026-06-29T09:50:00Z',
          canResume: true,
        ),
      ],
      currentSelectedSessionId: 'imported',
      lastInteractionAt: now,
      now: now,
    );

    expect(selected, 'imported');
  });

  test('2 小时内缓存选中会话优先于其他可继续会话', () {
    final now = DateTime.parse('2026-06-29T10:00:00Z');

    final selected = resolveStartupSelectedSessionId(
      sessions: [
        _session(
          id: 'resumable',
          lastUpdatedAt: '2026-06-29T09:30:00Z',
          canResume: true,
        ),
        _session(
          id: 'cached',
          lastUpdatedAt: '2026-06-29T09:50:00Z',
          canResume: true,
        ),
      ],
      cachedSelectedSessionId: 'cached',
      lastInteractionAt: now.subtract(const Duration(minutes: 15)),
      now: now,
    );

    expect(selected, 'cached');
  });
}

RemoteSessionModel _session({
  required String id,
  required String lastUpdatedAt,
  String status = 'completed',
  bool canResume = false,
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
    createdAt: lastUpdatedAt,
    lastUpdatedAt: lastUpdatedAt,
    canResume: canResume,
  );
}
