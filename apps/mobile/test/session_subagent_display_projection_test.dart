import 'dart:collection';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/session_subagent_display_projection.dart';

const timestamp = '2026-11-02T10:00:00Z';
GatewayEvent state(Map<String, dynamic> agent) => GatewayEvent(
  type: 'session-subagents-updated',
  timestamp: timestamp,
  sessionId: 'session',
  payload: {
    'turnId': 'unrelated-parent',
    'agents': [
      {
        'id': 'a',
        'name': 'Agent',
        'status': 'running',
        'threadId': 'child',
        'turnId': 'old-turn',
        ...agent,
      },
    ],
  },
);
SessionSubagentSnapshotModel snapshot(Map<String, dynamic> agent) =>
    SessionSubagentSnapshotModel.fromEvent(state(agent))!;

void main() {
  test('Codex 旧快照只从同线程的真实启动项恢复父轮与调用', () {
    GatewayEvent activity(String kind) => GatewayEvent(
      type: 'session-output', timestamp: timestamp, sessionId: 'session',
      payload: {'jsonPayload': {'turnId': 'parent', 'item': {
        'type': 'subAgentActivity', 'kind': kind, 'agentThreadId': 'child', 'id': kind,
      }}},
    );
    final original = state({'status': 'completed', 'revision': 8});
    final agent = SessionSubagentSnapshotModel.fromEvents(
      [original, activity('started'), activity('interacted')], provider: 'codex',
    )!.agents.single;
    expect([agent.parentTurnId, agent.originToolCallId, agent.status], ['parent', 'started', 'completed']);
    expect(SessionSubagentSnapshotModel.fromEvents([original, activity('interacted')], provider: 'codex')!.agents.single.parentTurnId, isNull);
  });
  test('同运行 latest 更新保留历史父锚和最大指标，不污染原始实时快照', () {
    final latest = snapshot({'revision': 2, 'toolCallCount': 2});
    final events = [
      state({'revision': 1, 'toolCallCount': 5}),
    ];
    final result = SessionSubagentDisplayProjection().project(
      revision: 1,
      events: events,
      provider: 'claude-code',
      sessionId: 'session',
      latest: latest,
    )!;
    expect(result.agents.single.parentTurnId, 'old-turn');
    expect(result.agents.single.toolCallCount, 5);
    expect(latest.agents.single.parentTurnId, isNull);
    expect(latest.agents.single.toolCallCount, 2);
    expect(events.length, 1);
  });

  test('provider 回填在 latest 合并之后，新运行不能继承展示假锚', () {
    final projection = SessionSubagentDisplayProjection();
    final events = [
      state({
        'revision': 1,
        'toolCallCount': 5,
        'lastToolActivityAt': timestamp,
      }),
    ];
    expect(
      projection
          .project(
            revision: 1,
            events: events,
            provider: 'claude-code',
            sessionId: 'session',
          )!
          .agents
          .single
          .parentTurnId,
      'old-turn',
    );
    for (final changes in [
      {'turnId': 'new-turn'},
      {'threadId': 'new-thread', 'turnId': 'new-turn'},
    ]) {
      final latest = snapshot({'revision': 2, ...changes});
      final result = projection
          .project(
            revision: 1,
            events: events,
            provider: 'claude-code',
            sessionId: 'session',
            latest: latest,
          )!
          .agents
          .single;
      expect(result.parentTurnId, 'new-turn');
      expect(result.toolCallCount, isNull);
      expect(result.lastToolActivityAt, isNull);
      expect(latest.agents.single.parentTurnId, isNull);
    }
  });

  test('显式父锚遵循子轮次不变锚、换线程与新发起重绑、迟到 revision 不覆盖', () {
    final events = [
      state({
        'revision': 3,
        'parentTurnId': 'parent',
        'originToolCallId': 'spawn',
        'toolCallCount': 9,
      }),
    ];
    SessionSubagentModel project(Map<String, dynamic> fields) =>
        SessionSubagentDisplayProjection()
            .project(
              revision: 1,
              events: events,
              provider: 'codex',
              sessionId: 'session',
              latest: snapshot({'revision': 4, ...fields}),
            )!
            .agents
            .single;
    final newTurn = project({'turnId': 'child-new'});
    expect(newTurn.parentTurnId, 'parent');
    expect(newTurn.originToolCallId, 'spawn');
    expect(newTurn.toolCallCount, isNull);
    final newThread = project({'threadId': 'new-thread'});
    expect(newThread.parentTurnId, isNull);
    expect(newThread.originToolCallId, isNull);
    final newParent = project({'parentTurnId': 'new-parent'});
    expect(newParent.parentTurnId, 'new-parent');
    expect(newParent.originToolCallId, isNull);
    final newOrigin = project({'originToolCallId': 'new-call'});
    expect(newOrigin.parentTurnId, isNull);
    expect(newOrigin.originToolCallId, 'new-call');
    final stale = project({
      'revision': 2,
      'threadId': 'stale-thread',
      'toolCallCount': 1,
    });
    expect(stale.parentTurnId, 'parent');
    expect(stale.toolCallCount, 9);
  });

  test('空缓存命中及 session/provider/revision/latest identity 分别失效', () {
    final projection = SessionSubagentDisplayProjection();
    final empty = _CountingEvents([]);
    expect(
      projection.project(
        revision: 0,
        events: empty,
        provider: 'codex',
        sessionId: 's',
      ),
      isNull,
    );
    empty.reads = 0;
    expect(
      projection.project(
        revision: 0,
        events: empty,
        provider: 'codex',
        sessionId: 's',
      ),
      isNull,
    );
    expect(empty.reads, 0);
    final events = _CountingEvents([state({})]);
    final first = projection.project(
      revision: 1,
      events: events,
      provider: 'codex',
      sessionId: 's',
    );
    events.reads = 0;
    expect(
      projection.project(
        revision: 1,
        events: events,
        provider: 'codex',
        sessionId: 's',
      ),
      same(first),
    );
    expect(events.reads, 0);
    for (final key in [
      (2, 'codex', 's', null),
      (2, 'claude-code', 's', null),
      (2, 'claude-code', 'other', null),
      (2, 'claude-code', 'other', snapshot({})),
      (2, 'claude-code', 'other', snapshot({})),
    ]) {
      events.reads = 0;
      projection.project(
        revision: key.$1,
        events: events,
        provider: key.$2,
        sessionId: key.$3,
        latest: key.$4,
      );
      expect(events.reads, greaterThan(0));
    }
  });

  test('尾窗口 10000 事件、200 任务及重复构建缓存性能边界', () {
    final values = [
      state({'id': 'outside-window'}),
    ];
    for (var i = 0; i < 10000; i++) {
      values.add(
        state({
          'id': 'agent-${i % 200}',
          'revision': i + 1,
          'toolCallCount': i ~/ 200,
        }),
      );
    }
    final events = _CountingEvents(values);
    final latest = SessionSubagentSnapshotModel.fromEvents(values)!;
    expect(latest.totalCount, 20);
    final projection = SessionSubagentDisplayProjection();
    final timer = Stopwatch()..start();
    final result = projection.project(
      revision: 1,
      events: events,
      provider: 'claude-code',
      sessionId: 'session',
      latest: latest,
    )!;
    timer.stop();
    final replayMicros = timer.elapsedMicroseconds;
    expect(result.totalCount, 200);
    expect(result.agents.any((a) => a.id == 'outside-window'), isFalse);
    expect(events.firstReadIndex, 1);
    expect(latest.totalCount, 20);
    expect(latest.agents.every((a) => a.parentTurnId == null), isTrue);
    events.reads = 0;
    timer
      ..reset()
      ..start();
    for (var i = 0; i < 10000; i++) {
      expect(
        projection.project(
          revision: 1,
          events: events,
          provider: 'claude-code',
          sessionId: 'session',
          latest: latest,
        ),
        same(result),
      );
    }
    timer.stop();
    expect(events.reads, 0);
    // 不设易受共享 CI 负载影响的毫秒阈值；读取次数和容量是稳定的性能约束。
    // ignore: avoid_print
    print(
      'subagent display: 10000 events/200 agents replay ${replayMicros}us; '
      '10000 cache hits ${timer.elapsedMicroseconds}us, event reads=${events.reads}',
    );
  });
}

class _CountingEvents extends ListBase<GatewayEvent> {
  _CountingEvents(this.values);
  final List<GatewayEvent> values;
  int reads = 0;
  int? firstReadIndex;
  @override
  int get length {
    reads++;
    return values.length;
  }

  @override
  set length(int value) => throw UnsupportedError('read only');
  @override
  GatewayEvent operator [](int index) {
    reads++;
    firstReadIndex ??= index;
    return values[index];
  }

  @override
  void operator []=(int index, GatewayEvent value) =>
      throw UnsupportedError('read only');
}
