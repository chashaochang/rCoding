import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';

void main() {
  group('SessionSubagentSnapshotModel', () {
    GatewayEvent stateEvent(
      int? revision,
      String status,
      String turnId,
      int second, {
      String? activityType,
    }) {
      return GatewayEvent(
        type: 'session-subagents-updated',
        timestamp: '2026-10-22T10:00:0$second.000Z',
        sessionId: 'session-1',
        payload: {
          'sessionId': 'session-1',
          'threadId': 'parent',
          'agents': [
            {
              'id': 'agent',
              'name': 'Worker',
              'revision': revision,
              'status': status,
              'turnId': turnId,
              'activityType': activityType,
            },
          ],
        },
      );
    }

    test('完成后再次派活按 revision 恢复运行且迟到快照不回退', () {
      final completed = stateEvent(1, 'completed', 'old', 1);
      final restarted = stateEvent(
        2,
        'running',
        'old',
        2,
        activityType: 'starting',
      );
      final running = stateEvent(
        3,
        'running',
        'new',
        3,
        activityType: 'command',
      );
      expect(
        SessionSubagentSnapshotModel.fromEvents([
          completed,
          restarted,
        ])!.activeCount,
        1,
      );
      final snapshot = SessionSubagentSnapshotModel.fromEvents([
        completed,
        restarted,
        running,
        completed,
      ])!;
      expect(snapshot.activeCount, 1);
      expect(snapshot.agents.single.turnId, 'new');
      expect(snapshot.agents.single.activityType, 'command');
      expect(
        SessionSubagentSnapshotModel.fromEvents([
          completed,
          running,
          stateEvent(4, 'completed', 'new', 4),
        ])!.completedCount,
        1,
      );
    });

    test('旧格式允许新轮次恢复运行但不接受旧快照或同轮迟到 active', () {
      final old = stateEvent(null, 'completed', 'old', 1);
      final running = stateEvent(
        null,
        'running',
        'new',
        3,
        activityType: 'command',
      );
      expect(
        SessionSubagentSnapshotModel.fromEvents([
          old,
          running,
          old,
        ])!.activeCount,
        1,
      );
      expect(
        SessionSubagentSnapshotModel.fromEvents([
          old,
          stateEvent(null, 'running', 'old', 2),
        ])!.completedCount,
        1,
      );
    });

    test('从 session-subagents-updated 事件解析子智能体快照', () {
      final snapshot = SessionSubagentSnapshotModel.fromEvent(
        const GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: '2026-06-20T10:00:00.000Z',
          sessionId: 'session-1',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'turnId': 'turn-1',
            'agents': [
              {
                'id': 'agent-a',
                'name': '安全检查',
                'status': 'running',
                'task': 'security_review',
                'summary': '正在检查权限边界',
                'activityType': 'command',
                'activitySummary': '执行命令：flutter test',
                'lastActivityAt': '2026-06-20T09:59:59.000Z',
                'turnId': 'child-turn-1',
              },
              {'id': 'agent-b', 'name': '测试检查', 'status': 'pending'},
            ],
          },
        ),
      );

      expect(snapshot, isNotNull);
      expect(snapshot!.sessionId, 'session-1');
      expect(snapshot.turnId, 'turn-1');
      expect(snapshot.totalCount, 2);
      expect(snapshot.runningCount, 1);
      expect(snapshot.activeAgent?.name, '安全检查');
      expect(snapshot.activeAgent?.task, 'security_review');
      expect(snapshot.activeAgent?.activityType, 'command');
      expect(snapshot.activeAgent?.activitySummary, '执行命令：flutter test');
      expect(snapshot.activeAgent?.lastActivityAt, '2026-06-20T09:59:59.000Z');
      expect(snapshot.activeAgent?.turnId, 'child-turn-1');
    });

    test('多条事件按 agent id 合并最新状态', () {
      final snapshot = SessionSubagentSnapshotModel.fromEvents(const [
        GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: '2026-06-20T10:00:00.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'agents': [
              {
                'id': 'agent-a',
                'name': '安全检查',
                'status': 'running',
                'task': 'security_review',
                'summary': '正在检查权限边界',
              },
            ],
          },
        ),
        GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: '2026-06-20T10:00:01.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'agents': [
              {
                'id': 'agent-a',
                'name': '安全检查',
                'status': 'completed',
                'result': '未发现高风险问题',
              },
              {
                'id': 'agent-b',
                'name': '测试检查',
                'status': 'waitingApproval',
                'summary': '等待授权',
              },
            ],
          },
        ),
      ]);

      expect(snapshot, isNotNull);
      expect(snapshot!.agents.length, 2);
      expect(snapshot.agents[0].status, SessionSubagentModel.completed);
      expect(snapshot.agents[0].task, 'security_review');
      expect(snapshot.agents[0].summary, '正在检查权限边界');
      expect(snapshot.agents[0].result, '未发现高风险问题');
      expect(snapshot.activeAgent?.id, 'agent-b');
    });

    test('未知状态降级为待处理', () {
      final snapshot = SessionSubagentSnapshotModel.fromEvent(
        const GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: '2026-06-20T10:00:00.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'agents': [
              {'id': 'agent-a', 'name': '安全检查', 'status': 'queued'},
            ],
          },
        ),
      );

      expect(snapshot, isNotNull);
      expect(snapshot!.agents.single.status, SessionSubagentModel.pending);
      expect(snapshot.activeAgent?.id, 'agent-a');
    });

    test('中断 Agent 单独分组且可由后续 running 恢复', () {
      final snapshot = SessionSubagentSnapshotModel.fromEvents(const [
        GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: '2026-07-29T05:33:20.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'agents': [
              {
                'id': 'agent-a',
                'name': '测试检查',
                'status': 'interrupted',
                'activityType': 'interrupted',
                'activitySummary': '子 Agent 已中断',
              },
            ],
          },
        ),
        GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: '2026-07-29T05:33:21.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'agents': [
              {
                'id': 'agent-a',
                'name': '测试检查',
                'status': 'running',
                'activityType': 'command',
                'activitySummary': '执行命令：flutter test',
              },
              {'id': 'agent-b', 'name': '代码检查', 'status': 'interrupted'},
            ],
          },
        ),
      ]);

      expect(snapshot!.activeCount, 1);
      expect(snapshot.interruptedCount, 1);
      expect(snapshot.completedCount, 0);
      expect(snapshot.agents.first.status, SessionSubagentModel.running);
      expect(snapshot.activeAgents.single.activitySummary, '执行命令：flutter test');
      expect(snapshot.interruptedAgents.single.id, 'agent-b');
    });

    test('父会话结束会保留已中断 Agent', () {
      final snapshot = SessionSubagentSnapshotModel.fromEvents(const [
        GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: '2026-07-29T05:33:20.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'agents': [
              {'id': 'agent-a', 'name': '测试检查', 'status': 'interrupted'},
            ],
          },
        ),
        GatewayEvent(
          type: 'session-finished',
          timestamp: '2026-07-29T05:33:21.000Z',
          payload: {'status': 'completed'},
        ),
      ]);

      expect(snapshot!.agents.single.status, SessionSubagentModel.interrupted);
      expect(snapshot.interruptedCount, 1);
      expect(snapshot.completedCount, 0);
    });

    test('空目标 wait 不会使用工具调用 ID 制造 Agent', () {
      final snapshot = SessionSubagentSnapshotModel.fromEvents(const [
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-07-29T05:33:20.000Z',
          sessionId: 'session-1',
          payload: {
            'jsonPayload': {
              'item': {
                'type': 'collabAgentToolCall',
                'id': 'call-wait-empty',
                'tool': 'wait',
                'receiverThreadIds': [],
                'agentsStates': {},
              },
            },
          },
        ),
      ]);

      expect(snapshot, isNull);
    });

    test('空子智能体列表不会生成快照', () {
      final snapshot = SessionSubagentSnapshotModel.fromEvent(
        const GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: '2026-06-20T10:00:00.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'agents': [],
          },
        ),
      );

      expect(snapshot, isNull);
    });

    test('从真实 collabAgentToolCall 恢复 Agent 并在会话结束时收口', () {
      final snapshot = SessionSubagentSnapshotModel.fromEvents(const [
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-07-21T10:00:00.000Z',
          sessionId: 'session-1',
          payload: {
            'eventType': 'item/started',
            'jsonPayload': {
              'threadId': 'thread-1',
              'turnId': 'turn-1',
              'item': {
                'type': 'collabAgentToolCall',
                'tool': 'spawnAgent',
                'prompt': '检查鉴权边界\n只返回高风险问题',
                'receiverThreadIds': ['agent-security'],
                'status': 'inProgress',
              },
            },
          },
        ),
        GatewayEvent(
          type: 'session-finished',
          timestamp: '2026-07-21T10:00:01.000Z',
          sessionId: 'session-1',
          payload: {'status': 'completed'},
        ),
      ]);

      expect(snapshot, isNotNull);
      expect(snapshot!.agents.single.id, 'agent-security');
      expect(snapshot.agents.single.name, '检查鉴权边界');
      expect(snapshot.agents.single.turnId, isNull);
      expect(snapshot.agents.single.parentTurnId, 'turn-1');
      expect(snapshot.agents.single.status, SessionSubagentModel.completed);
      expect(snapshot.hasActiveAgents, isFalse);
    });

    SessionSubagentModel agent(Map<String, dynamic> fields) =>
        SessionSubagentModel.fromJson({
          'id': 'agent',
          'name': 'Worker',
          'status': 'running',
          'threadId': 'child',
          'turnId': 'child-turn',
          ...fields,
        }, fallbackUpdatedAt: '2026-11-02T10:00:00Z');

    test('可靠指标保留零值，拒绝非整数、负数、非安全整数和无效时间', () {
      for (final value in [
        null,
        '0',
        -1,
        1.2,
        double.infinity,
        9007199254740992,
      ]) {
        final model = agent({
          'toolCallCount': value,
          'lastToolActivityAt': 'invalid',
        });
        expect(model.toolCallCount, isNull);
        expect(model.lastToolActivityAt, isNull);
      }
      final model = agent({
        'parentTurnId': ' parent ',
        'originToolCallId': ' call ',
        'toolCallCount': 0,
        'lastToolActivityAt': '2026-11-02T10:00:00Z',
      });
      final copy = model.copyWith(status: 'completed');
      expect(copy.parentTurnId, 'parent');
      expect(copy.originToolCallId, 'call');
      expect(copy.toolCallCount, 0);
      expect(copy.lastToolActivityAt, DateTime.utc(2026, 11, 2, 10));
      expect(copy.copyWith(toolCallCount: -1).toolCallCount, 0);
    });

    test('同运行指标取最大值，不累计重放且不以普通活动冒充工具时间', () {
      final first = agent({
        'revision': 1,
        'toolCallCount': 5,
        'lastToolActivityAt': '2026-11-02T10:00:00Z',
      });
      final merged = first
          .merge(
            agent({
              'revision': 2,
              'toolCallCount': 2,
              'lastToolActivityAt': '2026-11-02T09:00:00Z',
              'lastActivityAt': '2026-11-02T11:00:00Z',
            }),
          )
          .merge(agent({'revision': 3, 'toolCallCount': -1}));
      expect(merged.toolCallCount, 5);
      expect(merged.lastToolActivityAt, first.lastToolActivityAt);
      expect(merged.merge(first), same(merged));
      final later = merged.merge(
        agent({
          'revision': 4,
          'toolCallCount': 8,
          'lastToolActivityAt': '2026-11-02T12:00:00Z',
        }),
      );
      expect(later.toolCallCount, 8);
      expect(later.lastToolActivityAt, DateTime.utc(2026, 11, 2, 12));
    });

    test('新运行清指标但子轮次改变和恢复不改变父发起锚', () {
      final first = agent({
        'revision': 1,
        'toolCallCount': 5,
        'lastToolActivityAt': '2026-11-02T10:00:00Z',
        'parentTurnId': 'parent-turn',
        'originToolCallId': 'spawn',
      });
      for (final previous in [
        first,
        first.copyWith(status: 'completed'),
        first.copyWith(status: 'interrupted'),
      ]) {
        final next = previous.merge(
          agent({'revision': 2, 'turnId': 'child-new'}),
        );
        expect(next.toolCallCount, isNull);
        expect(next.lastToolActivityAt, isNull);
        expect(next.parentTurnId, 'parent-turn');
        expect(next.originToolCallId, 'spawn');
      }
      final restarted = first
          .copyWith(status: 'completed')
          .merge(agent({'revision': 2, 'toolCallCount': 0}));
      expect(restarted.toolCallCount, 0);
      expect(restarted.lastToolActivityAt, isNull);
      final rebound = first.merge(
        agent({'revision': 2, 'threadId': 'new-child'}),
      );
      expect(rebound.parentTurnId, isNull);
      expect(rebound.originToolCallId, isNull);
      expect(rebound.toolCallCount, isNull);
      final newParent = first.merge(
        agent({'revision': 2, 'parentTurnId': 'parent-new'}),
      );
      expect(newParent.parentTurnId, 'parent-new');
      expect(newParent.originToolCallId, isNull);
      final newCall = first.merge(
        agent({'revision': 2, 'originToolCallId': 'spawn-new'}),
      );
      expect(newCall.parentTurnId, isNull);
      expect(newCall.originToolCallId, 'spawn-new');
    });

    test('仅 Claude 最终结果用任务自身轮次恢复旧父锚，不用快照顶层轮次', () {
      final event = GatewayEvent(
        type: 'session-subagents-updated',
        timestamp: '2026-11-02T10:00:00Z',
        payload: {
          'turnId': 'unrelated-parent',
          'agents': [
            {'id': 'a', 'turnId': 'task-parent'},
            {'id': 'b'},
            {'id': 'c', 'turnId': 'child', 'parentTurnId': 'explicit'},
          ],
        },
      );
      for (final provider in [null, 'codex']) {
        expect(
          SessionSubagentSnapshotModel.fromEvents([
            event,
          ], provider: provider)!.agents.first.parentTurnId,
          isNull,
        );
      }
      final result = SessionSubagentSnapshotModel.fromEvents([
        event,
      ], provider: 'claude-code')!;
      expect(result.agents.map((a) => a.parentTurnId), [
        'task-parent',
        null,
        'explicit',
      ]);
      final first = stateEvent(2, 'running', 'old-task-parent', 2);
      final newer = stateEvent(3, 'running', 'new-task-parent', 3);
      final old = stateEvent(1, 'running', 'stale-task-parent', 1);
      expect(
        SessionSubagentSnapshotModel.fromEvents([
          first,
          newer,
          old,
        ], provider: 'claude-code')!.agents.single.parentTurnId,
        'new-task-parent',
      );
    });

    test('单快照和 raw collab 所有路径遵守自定义容量及 200 上限', () {
      GatewayEvent raw(String tool, List<String> ids, String turn) =>
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-11-02T10:00:00Z',
            payload: {
              'jsonPayload': {
                'turn': {'id': turn},
                'item': {
                  'id': 'spawn-call',
                  'type': 'collabAgentToolCall',
                  'tool': tool,
                  'receiverThreadIds': ids,
                },
              },
            },
          );
      final ids = List.generate(240, (i) => 'agent-$i');
      final snapshot = GatewayEvent(
        type: 'session-subagents-updated',
        timestamp: '2026-11-02T10:00:00Z',
        payload: {
          'agents': [
            for (final id in ids) {'id': id},
          ],
        },
      );
      for (final event in [snapshot, raw('spawnAgent', ids, 'parent')]) {
        expect(
          SessionSubagentSnapshotModel.fromEvents([event])!.totalCount,
          20,
        );
        expect(
          SessionSubagentSnapshotModel.fromEvents([
            event,
          ], limit: 0)!.totalCount,
          1,
        );
        expect(
          SessionSubagentSnapshotModel.fromEvents([
            event,
          ], limit: 999)!.totalCount,
          200,
        );
      }
      final history = SessionSubagentSnapshotModel.fromEvents([
        raw('spawnAgent', ids, 'parent'),
        raw('wait', ids, 'later-parent'),
        raw('closeAgent', ids, 'later-parent'),
      ], limit: 200)!;
      expect(history.totalCount, 200);
      expect(history.agents.first.id, 'agent-40');
      expect(
        history.agents.every(
          (a) =>
              a.isCompleted &&
              a.parentTurnId == 'parent' &&
              a.originToolCallId == 'spawn-call' &&
              a.turnId == null,
        ),
        isTrue,
      );
    });

    test('只保留最近 20 个 Agent', () {
      final events = List.generate(
        24,
        (index) => GatewayEvent(
          type: 'session-subagents-updated',
          timestamp:
              '2026-07-21T10:00:${index.toString().padLeft(2, '0')}.000Z',
          sessionId: 'session-1',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'agents': [
              {
                'id': 'agent-$index',
                'name': 'Agent $index',
                'status': 'running',
              },
            ],
          },
        ),
      );

      final snapshot = SessionSubagentSnapshotModel.fromEvents(events);
      expect(snapshot!.agents.length, 20);
      expect(snapshot.agents.first.id, 'agent-4');
    });
  });
}
