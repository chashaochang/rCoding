import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_older_batch_probe.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';

void main() {
  test('已物化 assistant 的 started delta completed 不会误判为新消息', () {
    final probe = SessionConversationOlderBatchProbe(
      baselineReadableMessageIds: const {'answer-existing'},
      initialTimeline: AgentTimelinePage.empty,
    );

    probe.consumeEvents([
      _assistantStarted('answer-existing', second: 1),
      _assistantDelta('answer-existing', '增量', second: 2),
      _assistantCompleted('answer-existing', '完整回答', second: 3),
    ]);

    expect(probe.hasReadablePrepend, isFalse);
    expect(probe.newReadableMessageIds, isEmpty);
  });

  test('同一 item 的 started delta completed 只登记一个可读 ID', () {
    final probe = SessionConversationOlderBatchProbe(
      baselineReadableMessageIds: const {},
      initialTimeline: AgentTimelinePage.empty,
    );

    probe.consumeEvents([
      _assistantStarted('answer-new', second: 1),
      _assistantDelta('answer-new', '增量', second: 2),
      _assistantCompleted('answer-new', '完整回答', second: 3),
    ]);

    expect(probe.newReadableMessageIds, const {'answer-new'});
    expect(probe.hasReadablePrepend, isTrue);
  });

  test('命令页不会停止续读，后续用户或助手消息会立即命中', () {
    final probe = SessionConversationOlderBatchProbe(
      baselineReadableMessageIds: const {},
      initialTimeline: const AgentTimelinePage(
        items: [],
        hasMore: true,
        nextCursor: 'timeline-before-2',
      ),
    );

    probe.consumeEvents([_commandCompleted('command-1', second: 3)]);
    expect(probe.hasReadablePrepend, isFalse);

    probe.consume(
      events: [_userInput('更早问题', second: 1)],
      incomingTimeline: const AgentTimelinePage(
        items: [
          AgentTimelineItem(
            itemId: 'timeline-answer',
            sessionId: 'session-probe',
            kind: 'assistant-message',
            createdAt: '2026-09-29T00:00:02.000Z',
            text: '更早 Timeline 回答',
            status: 'completed',
            firstSequence: 1,
            lastSequence: 1,
          ),
        ],
        hasMore: false,
      ),
    );

    expect(probe.hasReadablePrepend, isTrue);
    expect(probe.newReadableMessageIds, contains('timeline-answer'));
    expect(
      probe.newReadableMessageIds,
      contains('user-session-probe-2026-09-29T00:00:01.000Z'),
    );
    expect(probe.timelineBatch.items.single.itemId, 'timeline-answer');
    expect(probe.timelineBatch.hasMore, isFalse);
  });

  test('探测历史页不会修改 Store revision 或当前消息', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: _session,
      events: [_assistantCompleted('current-answer', '当前回答', second: 5)],
      hasMoreOlderEvents: true,
      nextEventsBefore: '2026-09-29T00:00:05.000Z',
    );
    final beforeRevision = store.state.revision;
    final beforeMessages = store.state.messages;
    final probe = SessionConversationOlderBatchProbe(
      baselineReadableMessageIds: {
        for (final message in beforeMessages)
          if (message.isUser || message.isAssistant) message.id,
      },
      initialTimeline: AgentTimelinePage.empty,
    );

    probe.consumeEvents([
      _assistantCompleted('older-answer', '更早回答', second: 2),
    ]);

    expect(probe.hasReadablePrepend, isTrue);
    expect(store.state.revision, beforeRevision);
    expect(identical(store.state.messages, beforeMessages), isTrue);
  });
}

const _session = RemoteSessionModel(
  id: 'session-probe',
  provider: 'codex',
  title: '历史探测测试',
  workspacePath: '/data/project',
  status: 'completed',
  command: 'codex',
  args: [],
  prompt: '初始需求',
  createdAt: '2026-09-29T00:00:00.000Z',
  lastUpdatedAt: '2026-09-29T00:00:05.000Z',
);

GatewayEvent _assistantStarted(String itemId, {required int second}) {
  return _outputEvent(
    eventType: 'item/started',
    second: second,
    jsonPayload: {
      'turnId': 'turn-$itemId',
      'item': {
        'id': itemId,
        'type': 'agentMessage',
        'phase': 'final_answer',
        'text': '',
      },
    },
  );
}

GatewayEvent _assistantDelta(
  String itemId,
  String delta, {
  required int second,
}) {
  return _outputEvent(
    eventType: 'item/agentMessage/delta',
    second: second,
    jsonPayload: {'turnId': 'turn-$itemId', 'itemId': itemId, 'delta': delta},
  );
}

GatewayEvent _assistantCompleted(
  String itemId,
  String text, {
  required int second,
}) {
  return _outputEvent(
    eventType: 'item/completed',
    second: second,
    jsonPayload: {
      'turnId': 'turn-$itemId',
      'item': {
        'id': itemId,
        'type': 'agentMessage',
        'phase': 'final_answer',
        'text': text,
      },
    },
  );
}

GatewayEvent _commandCompleted(String itemId, {required int second}) {
  return _outputEvent(
    eventType: 'item/completed',
    second: second,
    jsonPayload: {
      'turnId': 'turn-command',
      'item': {
        'id': itemId,
        'type': 'commandExecution',
        'command': 'pwd',
        'aggregatedOutput': '/data/project',
        'exitCode': 0,
      },
    },
  );
}

GatewayEvent _userInput(String prompt, {required int second}) {
  return GatewayEvent(
    type: 'session-user-input',
    timestamp: _timestamp(second),
    sessionId: 'session-probe',
    payload: {'sessionId': 'session-probe', 'prompt': prompt},
  );
}

GatewayEvent _outputEvent({
  required String eventType,
  required int second,
  required Map<String, dynamic> jsonPayload,
}) {
  return GatewayEvent(
    type: 'session-output',
    timestamp: _timestamp(second),
    sessionId: 'session-probe',
    payload: {'eventType': eventType, 'jsonPayload': jsonPayload},
  );
}

String _timestamp(int second) =>
    DateTime.utc(2026, 9, 29, 0, 0, second).toIso8601String();
