import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';

void main() {
  for (final source in ['remote', 'live', 'older']) {
    test('Timeline 先到后 $source Events 不重复显示 legacy 回答', () {
      final store = SessionConversationStore();
      _commit(store, timeline: _page());
      final answer = store.state.messages.singleWhere((m) => m.isAssistant);
      final event = _legacyAnswer();
      switch (source) {
        case 'remote':
          _commit(store, events: [event]);
        case 'live':
          store.applyLiveBatch(session: _session, events: [event]);
        case 'older':
          store.prependOlderBatch(
            generation: store.beginOlderRequest(),
            session: _session,
            events: [event],
            timeline: AgentTimelinePage.empty,
            hasMoreOlderEvents: false,
            updateTimelineCursor: false,
          );
      }
      final assistants = store.state.messages.where((m) => m.isAssistant);
      expect(assistants, hasLength(1));
      expect(assistants.single, same(answer));
      expect(assistants.single.text, '完整回答');
      expect(store.state.projectionEvents, contains(event));
    });
  }

  for (final status in ['streaming', 'completed']) {
    test('慢 HTTP 的旧 $status Timeline 不能覆盖实时完整回答', () {
      final store = SessionConversationStore();
      _commit(store, timeline: _page());
      store.applyLiveBatch(
        session: _session,
        timeline: _page(text: '最新完整回答', sequence: 3),
      );
      final answer = store.state.messages.singleWhere((m) => m.isAssistant);
      _commit(
        store,
        timeline: _page(text: '旧快照', sequence: 2, status: status),
      );
      expect(store.state.timeline.items.single.lastSequence, 3);
      expect(
        store.state.messages.singleWhere((m) => m.isAssistant),
        same(answer),
      );
      expect(answer.text, '最新完整回答');
      expect(answer.isComplete, isTrue);
    });
  }

  test('Timeline 旧条目被窗口淘汰并恢复热缓存后仍拒绝迟到兼容副本', () {
    final store = SessionConversationStore(maxTimelineItems: 1);
    _commit(store, timeline: _page());
    store.applyLiveBatch(
      session: _session,
      timeline: AgentTimelinePage(
        items: [
          AgentTimelineItem(
            itemId: 'new-turn',
            sessionId: _session.id,
            kind: 'assistant-message',
            turnId: 'turn-2',
            text: '下一轮',
            status: 'completed',
            createdAt: _at(10),
            firstSequence: 2,
            lastSequence: 2,
          ),
        ],
      ),
    );
    expect(store.state.timeline.items.single.itemId, 'new-turn');
    final restored = SessionConversationStore(maxTimelineItems: 1)
      ..restoreSnapshot(store.snapshotForCache());
    restored.applyLiveBatch(session: _session, events: [_legacyAnswer()]);
    expect(
      restored.state.messages.where((m) => m.isAssistant).map((m) => m.id),
      ['stable-answer', 'new-turn'],
    );
  });

  test('Timeline 首次映射按创建时间定位而非最后更新时间', () {
    final messages = const AgentTimelineMessageMapper().mapTimelineItems([
      for (final kind in [
        'assistant-message',
        'tool-call',
        'reasoning',
        'notification',
        'error',
      ])
        AgentTimelineItem(
          itemId: kind,
          sessionId: _session.id,
          kind: kind,
          createdAt: _at(1),
          updatedAt: _at(9),
          status: 'completed',
          text: '内容',
          message: '提示',
        ),
    ]);
    expect(messages, hasLength(5));
    expect(messages.map((m) => m.timestamp), everyElement(_at(1)));
  });
}

const _session = RemoteSessionModel(
  id: 'stable-session',
  provider: 'claude',
  title: '会话展示稳定性',
  workspacePath: '/data/project',
  status: 'completed',
  command: 'claude',
  args: [],
  prompt: '执行任务',
  createdAt: '2026-10-01T09:00:00Z',
  lastUpdatedAt: '2026-10-01T09:00:10Z',
);

String _at(int second) =>
    DateTime.utc(2026, 10, 1, 9, 0, second).toIso8601String();

AgentTimelinePage _page({
  String text = '完整回答',
  int sequence = 1,
  String status = 'completed',
}) => AgentTimelinePage(
  items: [
    AgentTimelineItem(
      itemId: 'stable-answer',
      sessionId: _session.id,
      turnId: 'turn-1',
      kind: 'assistant-message',
      text: text,
      status: status,
      createdAt: _at(1),
      updatedAt: _at(9),
      firstSequence: 1,
      lastSequence: sequence,
    ),
  ],
  latestSequence: sequence,
);

GatewayEvent _legacyAnswer() => GatewayEvent(
  type: 'session-output',
  sessionId: _session.id,
  timestamp: _at(2),
  payload: {
    'eventType': 'item/completed',
    'jsonPayload': {
      'turnId': 'turn-1',
      'item': {
        'type': 'agentMessage',
        'id': 'claude-message-turn-1',
        'text': '完整回答',
      },
    },
  },
);

void _commit(
  SessionConversationStore store, {
  List<GatewayEvent> events = const [],
  AgentTimelinePage timeline = AgentTimelinePage.empty,
}) {
  store.commitRemoteBatch(
    generation: store.beginRemoteRequest(),
    session: _session,
    events: events,
    timeline: timeline,
    hasMoreOlderEvents: false,
  );
}
