import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/models/schedule_draft.dart';
import 'package:remote_vibecoding_mobile/services/session_detail_state_coordinator.dart';

void main() {
  test('问答发送失败后较新的待回答快照覆盖旧发送中状态', () {
    final coordinator = SessionDetailStateCoordinator();
    InputRequestModel request(String status, int revision) =>
        InputRequestModel.fromJson({
          'id': 'r',
          'sessionId': 's',
          'status': status,
          'revision': revision,
        });
    final token = coordinator.beginSnapshot();
    final sending = request('sending', 1);
    coordinator.observeEvent(_inputEvent('input-resolved', sending));
    final result = coordinator.reconcileInputRequests(
      token: token,
      current: [sending],
      incoming: [request('pending', 2)],
    );
    expect(result.single.status, 'pending');
    expect(result.single.revision, 2);
    final stale = coordinator.reconcileInputRequests(
      token: coordinator.beginSnapshot(),
      current: [sending],
      incoming: [request('pending', 0)],
    );
    expect(stale.single.status, 'sending');
  });
  test('旧初始事件快照不能覆盖请求期间收到的实时消息', () {
    final coordinator = SessionDetailStateCoordinator();
    final token = coordinator.beginSnapshot();
    final live = _event('live', second: 2);
    coordinator.observeEvent(live);

    final result = coordinator.reconcileEvents(
      token: token,
      current: [live],
      incoming: [_event('snapshot', second: 1)],
      replaceWhenUnchanged: true,
    );

    expect(result.map((item) => item.payload?['chunk']), ['snapshot', 'live']);
  });

  test('没有实时变化时初始化快照可以替换当前非权威窗口', () {
    final coordinator = SessionDetailStateCoordinator();
    final token = coordinator.beginSnapshot();

    final result = coordinator.reconcileEvents(
      token: token,
      current: [_event('cache', second: 0)],
      incoming: [_event('snapshot', second: 1)],
      replaceWhenUnchanged: true,
    );

    expect(result.map((item) => item.payload?['chunk']), ['snapshot']);
  });

  test('已解决审批不能被旧 pending 快照复活', () {
    final coordinator = SessionDetailStateCoordinator();
    final token = coordinator.beginSnapshot();
    const resolved = ApprovalRequestModel(
      id: 'approval-1',
      sessionId: 'session-1',
      status: 'approved',
      summary: 'resolved',
      reason: '',
      createdAt: '2026-09-28T01:00:00.000Z',
      resolvedAt: '2026-09-28T01:00:01.000Z',
    );
    coordinator.observeEvent(_approvalEvent('approval-resolved', resolved));

    final result = coordinator.reconcileApprovals(
      token: token,
      current: const [resolved],
      incoming: const [
        ApprovalRequestModel(
          id: 'approval-1',
          sessionId: 'session-1',
          status: 'pending',
          summary: 'stale',
          reason: '',
          createdAt: '2026-09-28T01:00:00.000Z',
        ),
      ],
    );

    expect(result.where((item) => item.isPending), isEmpty);
  });

  test('已解决输入请求不能被旧 pending 快照复活', () {
    final coordinator = SessionDetailStateCoordinator();
    final token = coordinator.beginSnapshot();
    const resolved = InputRequestModel(
      id: 'input-1',
      sessionId: 'session-1',
      status: 'submitted',
      summary: 'resolved',
      questions: [],
      createdAt: '2026-09-28T01:00:00.000Z',
      resolvedAt: '2026-09-28T01:00:01.000Z',
    );
    coordinator.observeEvent(_inputEvent('input-resolved', resolved));

    final result = coordinator.reconcileInputRequests(
      token: token,
      current: const [resolved],
      incoming: const [
        InputRequestModel(
          id: 'input-1',
          sessionId: 'session-1',
          status: 'pending',
          summary: 'stale',
          questions: [],
          createdAt: '2026-09-28T01:00:00.000Z',
        ),
      ],
    );

    expect(result.where((item) => item.isPending), isEmpty);
  });

  test('已处理草稿不能被旧 pending 快照重新加入', () {
    final coordinator = SessionDetailStateCoordinator();
    final token = coordinator.beginSnapshot();
    coordinator.observeEvent(
      const GatewayEvent(
        type: 'schedule-draft-updated',
        timestamp: '2026-09-28T01:00:01.000Z',
        sessionId: 'session-1',
        payload: {'draftId': 'draft-1', 'status': 'confirmed'},
      ),
    );

    final result = coordinator.reconcileScheduleDrafts(
      token: token,
      current: const [],
      incoming: const [_draft],
    );

    expect(result, isEmpty);
  });

  test('请求期间新建的 pending 项会覆盖旧 HTTP 内容并保留其他快照项', () {
    final coordinator = SessionDetailStateCoordinator();
    final token = coordinator.beginSnapshot();
    const live = ApprovalRequestModel(
      id: 'approval-live',
      sessionId: 'session-1',
      status: 'pending',
      summary: 'live',
      reason: '',
      createdAt: '2026-09-28T01:00:02.000Z',
    );
    coordinator.observeEvent(_approvalEvent('approval-requested', live));

    final result = coordinator.reconcileApprovals(
      token: token,
      current: const [live],
      incoming: const [
        ApprovalRequestModel(
          id: 'approval-live',
          sessionId: 'session-1',
          status: 'pending',
          summary: 'stale',
          reason: '',
          createdAt: '2026-09-28T01:00:01.000Z',
        ),
        ApprovalRequestModel(
          id: 'approval-snapshot',
          sessionId: 'session-1',
          status: 'pending',
          summary: 'snapshot',
          reason: '',
          createdAt: '2026-09-28T01:00:00.000Z',
        ),
      ],
    );

    expect(result.map((item) => item.id).toSet(), {
      'approval-live',
      'approval-snapshot',
    });
    expect(
      result.singleWhere((item) => item.id == 'approval-live').summary,
      'live',
    );
  });
}

GatewayEvent _event(String chunk, {required int second}) {
  return GatewayEvent(
    type: 'session-output',
    timestamp: '2026-09-28T01:00:0$second.000Z',
    sessionId: 'session-1',
    payload: {'stream': 'stdout', 'chunk': chunk},
  );
}

GatewayEvent _approvalEvent(String type, ApprovalRequestModel approval) {
  return GatewayEvent(
    type: type,
    timestamp: approval.resolvedAt ?? approval.createdAt,
    sessionId: approval.sessionId,
    payload: {
      'approval': {
        'id': approval.id,
        'sessionId': approval.sessionId,
        'status': approval.status,
        'summary': approval.summary,
        'reason': approval.reason,
        'createdAt': approval.createdAt,
        if (approval.resolvedAt != null) 'resolvedAt': approval.resolvedAt,
      },
    },
  );
}

GatewayEvent _inputEvent(String type, InputRequestModel request) {
  return GatewayEvent(
    type: type,
    timestamp: request.resolvedAt ?? request.createdAt,
    sessionId: request.sessionId,
    payload: {
      'request': {
        'id': request.id,
        'sessionId': request.sessionId,
        'status': request.status,
        'summary': request.summary,
        'questions': const [],
        'createdAt': request.createdAt,
        if (request.resolvedAt != null) 'resolvedAt': request.resolvedAt,
      },
    },
  );
}

const _draft = ScheduleDraftModel(
  id: 'draft-1',
  operation: 'create',
  sourceSessionId: 'session-1',
  status: 'pending',
  createdAt: '2026-09-28T01:00:00.000Z',
  expiresAt: '2026-09-28T02:00:00.000Z',
  confirmationToken: 'token',
);
