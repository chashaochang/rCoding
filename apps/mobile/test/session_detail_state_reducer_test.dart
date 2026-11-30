import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/models/session_token_usage.dart';
import 'package:remote_vibecoding_mobile/services/session_detail_state_reducer.dart';

void main() {
  test('审批按 id 更新并移到最前且不重复', () {
    const existing = [_approvalA, _approvalB];
    const updated = ApprovalRequestModel(
      id: 'approval-b',
      sessionId: 'session-1',
      status: 'resolved',
      summary: 'updated',
      reason: '',
      createdAt: '2026-07-11T00:00:02.000Z',
    );

    final result = SessionDetailStateReducer.mergeApproval(existing, updated);

    expect(result.map((item) => item.id), ['approval-b', 'approval-a']);
    expect(result.first.summary, 'updated');
  });

  test('输入请求按 id 更新并保留其他项', () {
    const existing = [_inputA, _inputB];
    const updated = InputRequestModel(
      id: 'input-a',
      sessionId: 'session-1',
      status: 'resolved',
      summary: 'updated',
      questions: [],
      createdAt: '2026-07-11T00:00:02.000Z',
    );

    final result = SessionDetailStateReducer.mergeInputRequest(
      existing,
      updated,
    );

    expect(result.map((item) => item.id), ['input-a', 'input-b']);
    expect(result.first.status, 'resolved');
  });

  test('非 Token 事件保持当前 Token 快照', () {
    const current = SessionTokenUsageModel(
      totalTokens: 10,
      totalInputTokens: 6,
      totalCachedInputTokens: 0,
      totalOutputTokens: 4,
      totalReasoningOutputTokens: 0,
      lastTokens: 10,
      lastInputTokens: 6,
      lastCachedInputTokens: 0,
      lastOutputTokens: 4,
      lastReasoningOutputTokens: 0,
      modelContextWindow: 1000,
      updatedAt: '2026-07-11T00:00:00.000Z',
    );
    const event = GatewayEvent(
      type: 'session-output',
      timestamp: '2026-07-11T00:00:01.000Z',
      payload: {'eventType': 'item/completed'},
    );

    final result = SessionDetailStateReducer.mergeTokenUsageEvent(
      current,
      event,
    );

    expect(identical(result, current), isTrue);
  });

  test('Token 事件解析并合并当前快照', () {
    const event = GatewayEvent(
      type: 'session-output',
      timestamp: '2026-07-11T00:00:01.000Z',
      payload: {
        'eventType': 'thread/tokenUsage/updated',
        'jsonPayload': {
          'turnId': 'turn-1',
          'tokenUsage': {
            'total': {'totalTokens': 20, 'inputTokens': 12},
            'last': {'totalTokens': 20, 'inputTokens': 12},
            'modelContextWindow': 1000,
          },
        },
      },
    );

    final result = SessionDetailStateReducer.mergeTokenUsageEvent(null, event);

    expect(result?.totalTokens, 20);
    expect(result?.turnId, 'turn-1');
  });

  test('计划终态完成且子智能体只读取相关事件', () {
    const events = [
      GatewayEvent(
        type: 'session-plan-updated',
        timestamp: '2026-07-11T00:00:01.000Z',
        payload: {
          'sessionId': 'session-1',
          'threadId': 'thread-1',
          'turnId': 'turn-1',
          'steps': [
            {'step': 'run tests', 'status': 'inProgress'},
          ],
        },
      ),
      GatewayEvent(
        type: 'session-subagents-updated',
        timestamp: '2026-07-11T00:00:02.000Z',
        payload: {
          'sessionId': 'session-1',
          'threadId': 'thread-1',
          'agents': [
            {'id': 'agent-1', 'name': 'worker', 'status': 'running'},
          ],
        },
      ),
    ];

    final plan = SessionDetailStateReducer.planSnapshotFromEvents(
      events,
      completeIfTerminalSession: true,
    );
    final subagents = SessionDetailStateReducer.subagentSnapshotFromEvents(
      events,
    );

    expect(plan?.isCompleted, isTrue);
    expect(subagents?.agents.single.id, 'agent-1');
  });
}

const _approvalA = ApprovalRequestModel(
  id: 'approval-a',
  sessionId: 'session-1',
  status: 'pending',
  summary: 'a',
  reason: '',
  createdAt: '2026-07-11T00:00:00.000Z',
);

const _approvalB = ApprovalRequestModel(
  id: 'approval-b',
  sessionId: 'session-1',
  status: 'pending',
  summary: 'b',
  reason: '',
  createdAt: '2026-07-11T00:00:01.000Z',
);

const _inputA = InputRequestModel(
  id: 'input-a',
  sessionId: 'session-1',
  status: 'pending',
  summary: 'a',
  questions: [],
  createdAt: '2026-07-11T00:00:00.000Z',
);

const _inputB = InputRequestModel(
  id: 'input-b',
  sessionId: 'session-1',
  status: 'pending',
  summary: 'b',
  questions: [],
  createdAt: '2026-07-11T00:00:01.000Z',
);
