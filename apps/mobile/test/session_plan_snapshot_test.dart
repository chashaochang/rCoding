import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/session_plan_snapshot.dart';

void main() {
  group('SessionPlanSnapshotModel', () {
    test('从 session-plan-updated 事件解析计划快照', () {
      final snapshot = SessionPlanSnapshotModel.fromEvent(
        const GatewayEvent(
          type: 'session-plan-updated',
          timestamp: '2026-06-18T10:00:00.000Z',
          sessionId: 'session-1',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'turnId': 'turn-1',
            'explanation': '先确认协议，再更新 App。',
            'steps': [
              {'step': '确认原生事件', 'status': 'completed'},
              {'step': '接入浮窗', 'status': 'inProgress'},
              {'step': '补测试', 'status': 'pending'},
            ],
          },
        ),
      );

      expect(snapshot, isNotNull);
      expect(snapshot!.sessionId, 'session-1');
      expect(snapshot.explanation, '先确认协议，再更新 App。');
      expect(snapshot.totalCount, 3);
      expect(snapshot.completedCount, 1);
      expect(snapshot.activeStep?.step, '接入浮窗');
    });

    test('多条事件使用最后一条有效计划', () {
      final snapshot = SessionPlanSnapshotModel.fromEvents(const [
        GatewayEvent(
          type: 'session-plan-updated',
          timestamp: '2026-06-18T10:00:00.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'turnId': 'turn-a',
            'steps': [
              {'step': '旧计划', 'status': 'completed'},
            ],
          },
        ),
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-06-18T10:00:01.000Z',
          payload: {'chunk': '普通输出'},
        ),
        GatewayEvent(
          type: 'session-plan-updated',
          timestamp: '2026-06-18T10:00:02.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'turnId': 'turn-b',
            'steps': [
              {'step': '新计划', 'status': 'inProgress'},
            ],
          },
        ),
      ]);

      expect(snapshot, isNotNull);
      expect(snapshot!.turnId, 'turn-b');
      expect(snapshot.steps.single.step, '新计划');
    });

    test('未知状态降级为待处理', () {
      final snapshot = SessionPlanSnapshotModel.fromEvent(
        const GatewayEvent(
          type: 'session-plan-updated',
          timestamp: '2026-06-18T10:00:00.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'turnId': 'turn-1',
            'steps': [
              {'step': '等待确认', 'status': 'blocked'},
            ],
          },
        ),
      );

      expect(snapshot, isNotNull);
      expect(snapshot!.steps.single.status, SessionPlanStepModel.pending);
      expect(snapshot.activeStep?.step, '等待确认');
    });

    test('当前任务前面的待处理项会按进度补齐为已完成', () {
      final snapshot = SessionPlanSnapshotModel.fromEvent(
        const GatewayEvent(
          type: 'session-plan-updated',
          timestamp: '2026-06-18T10:00:00.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'turnId': 'turn-1',
            'steps': [
              {'step': '准备', 'status': 'pending'},
              {'step': '执行', 'status': 'inProgress'},
              {'step': '验证', 'status': 'pending'},
            ],
          },
        ),
      );

      expect(snapshot, isNotNull);
      expect(snapshot!.steps[0].status, SessionPlanStepModel.completed);
      expect(snapshot.steps[1].status, SessionPlanStepModel.inProgress);
      expect(snapshot.steps[2].status, SessionPlanStepModel.pending);
      expect(snapshot.completedCount, 1);
    });

    test('终态会话会把旧计划快照补齐为已完成', () {
      final snapshot = SessionPlanSnapshotModel.fromEvents(const [
        GatewayEvent(
          type: 'session-plan-updated',
          timestamp: '2026-06-18T10:00:00.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'turnId': 'turn-1',
            'steps': [
              {'step': '准备', 'status': 'completed'},
              {'step': '执行', 'status': 'inProgress'},
              {'step': '验证', 'status': 'pending'},
            ],
          },
        ),
      ], completeIfTerminalSession: true);

      expect(snapshot, isNotNull);
      expect(snapshot!.completedCount, 3);
      expect(snapshot.isCompleted, isTrue);
      expect(
        snapshot.steps.every(
          (item) => item.status == SessionPlanStepModel.completed,
        ),
        isTrue,
      );
    });

    test('空计划不会生成快照', () {
      final snapshot = SessionPlanSnapshotModel.fromEvent(
        const GatewayEvent(
          type: 'session-plan-updated',
          timestamp: '2026-06-18T10:00:00.000Z',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'thread-1',
            'turnId': 'turn-1',
            'steps': [],
          },
        ),
      );

      expect(snapshot, isNull);
    });
  });
}
