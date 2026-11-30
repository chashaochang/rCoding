import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_edge_switcher.dart';

void main() {
  final now = DateTime.parse('2026-07-28T12:00:00Z');

  test('活跃会话超过两小时仍保留并排在普通近期会话前面', () {
    final candidates = buildSessionEdgeCandidates([
      _session(
        id: 'expired',
        status: 'completed',
        activityAt: '2026-07-28T08:00:00Z',
      ),
      _session(
        id: 'recent',
        status: 'completed',
        activityAt: '2026-07-28T11:30:00Z',
      ),
      _session(
        id: 'running-old',
        status: 'running',
        activityAt: '2026-07-27T12:00:00Z',
      ),
      _session(
        id: 'waiting-old',
        status: 'waiting-approval',
        activityAt: '2026-07-27T13:00:00Z',
      ),
      _session(
        id: 'hidden-running',
        status: 'running',
        activityAt: '2026-07-28T11:50:00Z',
        hiddenAt: '2026-07-28T11:55:00Z',
      ),
    ], now: now);

    expect(candidates.map((candidate) => candidate.session.id), [
      'waiting-old',
      'running-old',
      'recent',
    ]);
    expect(candidates.take(2).every((candidate) => candidate.isActive), isTrue);
  });

  test('两小时边界包含刚好达到窗口的会话并过滤未来异常时间', () {
    final candidates = buildSessionEdgeCandidates([
      _session(
        id: 'boundary',
        status: 'completed',
        activityAt: '2026-07-28T10:00:00Z',
      ),
      _session(
        id: 'future',
        status: 'completed',
        activityAt: '2026-07-29T10:00:00Z',
      ),
      _session(id: 'invalid', status: 'completed', activityAt: 'not-a-date'),
    ], now: now);

    expect(candidates.map((candidate) => candidate.session.id), ['boundary']);
  });

  test('候选最多十二个并按最近活动时间倒序', () {
    final sessions = List.generate(
      16,
      (index) => _session(
        id: 'session-$index',
        status: 'completed',
        activityAt: now.subtract(Duration(minutes: index)).toIso8601String(),
      ),
    );

    final candidates = buildSessionEdgeCandidates(sessions, now: now);

    expect(candidates, hasLength(12));
    expect(candidates.first.session.id, 'session-0');
    expect(candidates.last.session.id, 'session-11');
  });

  test('标题首字符优先使用自定义名称并将英文转为大写', () {
    expect(
      sessionEdgeLabel(
        _session(
          id: 'named',
          status: 'completed',
          activityAt: now.toIso8601String(),
          title: 'original',
          displayName: ' 任务总览 ',
        ),
      ),
      '任',
    );
    expect(
      sessionEdgeLabel(
        _session(
          id: 'english',
          status: 'completed',
          activityAt: now.toIso8601String(),
          title: 'deepseek metadata',
        ),
      ),
      'D',
    );
    expect(
      sessionEdgeLabel(
        _session(
          id: 'blank',
          status: 'completed',
          activityAt: now.toIso8601String(),
          title: '   ',
        ),
      ),
      isEmpty,
    );
  });

  test('悬浮条位置可序列化并限制纵向比例', () {
    final placement = SessionEdgePlacement.fromJson(const {
      'side': 'left',
      'verticalFraction': 1.4,
    });

    expect(placement.side, SessionEdgeSide.left);
    expect(placement.verticalFraction, 1);
    expect(placement.toJson(), {'side': 'left', 'verticalFraction': 1.0});

    final fallback = SessionEdgePlacement.fromJson(const {
      'side': 'unknown',
      'verticalFraction': -2,
    });
    expect(fallback.side, SessionEdgeSide.right);
    expect(fallback.verticalFraction, 0);
  });

  test('只为完成和失败会话生成结果标识', () {
    expect(
      sessionResultMarker(
        _session(
          id: 'completed',
          status: 'completed',
          activityAt: '2026-07-28T11:00:00Z',
        ),
      ),
      'completed:2026-07-28T11:00:00Z',
    );
    expect(
      sessionResultMarker(
        _session(
          id: 'failed',
          status: 'failed',
          activityAt: '2026-07-28T11:10:00Z',
        ),
      ),
      'failed:2026-07-28T11:10:00Z',
    );
    expect(
      sessionResultMarker(
        _session(
          id: 'running',
          status: 'running',
          activityAt: '2026-07-28T11:20:00Z',
        ),
      ),
      isNull,
    );
  });
}

RemoteSessionModel _session({
  required String id,
  required String status,
  required String activityAt,
  String title = '会话',
  String? displayName,
  String? hiddenAt,
}) {
  return RemoteSessionModel(
    id: id,
    provider: 'codex',
    title: title,
    displayName: displayName,
    workspacePath: '/data/project',
    status: status,
    command: 'codex',
    args: const [],
    prompt: title,
    createdAt: activityAt,
    lastUpdatedAt: activityAt,
    lastTurnFinishedAt: activityAt,
    hiddenAt: hiddenAt,
  );
}
