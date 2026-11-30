import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';

const session = RemoteSessionModel(
  id: 'delta-replay',
  provider: 'codex',
  title: '流式重放',
  workspacePath: '/project',
  status: 'running',
  command: 'codex',
  args: [],
  prompt: '',
  createdAt: '2026-11-08T00:00:00Z',
  lastUpdatedAt: '2026-11-08T00:00:00Z',
);
GatewayEvent delta(int index, String text) => GatewayEvent(
  type: 'session-output',
  sessionId: session.id,
  timestamp: DateTime.utc(
    2026,
    11,
    8,
  ).add(Duration(milliseconds: index)).toIso8601String(),
  payload: {
    'eventType': 'item/agentMessage/delta',
    'chunk': text,
    'jsonPayload': {'itemId': 'answer', 'turnId': 'turn', 'delta': text},
  },
);
void remote(SessionConversationStore store, List<GatewayEvent> events) {
  store.commitRemoteBatch(
    generation: store.beginRemoteRequest(),
    session: session,
    events: events,
    timeline: AgentTimelinePage.empty,
    hasMoreOlderEvents: false,
  );
}

String answer(SessionConversationStore store) =>
    store.state.messages.singleWhere((m) => m.id == 'answer').text;

void main() {
  test('实时增量被最近页重放时正文不能重复，压缩后的事件也应可识别', () {
    final store = SessionConversationStore();
    final events = [delta(1, '你好'), delta(2, '世界')];
    store.applyLiveBatch(session: session, events: events);
    expect(answer(store), '你好世界');
    remote(store, [...events, delta(3, '！')]);
    expect(answer(store), '你好世界！');
    remote(store, [...events, delta(3, '！')]);
    expect(answer(store), '你好世界！');
  });
  test('最近页先到、实时副本后到时不重复，合法相同文本仍应追加', () {
    final store = SessionConversationStore();
    final events = [delta(1, '哈'), delta(2, '哈')];
    remote(store, events);
    store.applyLiveBatch(session: session, events: [...events, delta(3, '哈')]);
    expect(answer(store), '哈哈哈');
  });
  test('同一帧重复事件只消费一次', () {
    final store = SessionConversationStore();
    final event = delta(1, '正文');
    store.applyLiveBatch(session: session, events: [event, event]);
    expect(answer(store), '正文');
  });
  test('已有历史后的有序快速批次仍对帧内重复增量去重', () {
    final store = SessionConversationStore();
    store.applyLiveBatch(session: session, events: [delta(1, '甲')]);
    final next = delta(2, '乙');
    store.applyLiveBatch(session: session, events: [next, next]);
    expect(answer(store), '甲乙');
    store.updateSessionContext(session: session);
    expect(answer(store), '甲乙');
  });
  test('热快照恢复后最近页重放不再次追加', () {
    final first = SessionConversationStore();
    final events = [delta(1, '第一段'), delta(2, '第二段')];
    first.applyLiveBatch(session: session, events: events);
    final restored = SessionConversationStore()
      ..restoreSnapshot(first.snapshotForCache());
    remote(restored, events);
    expect(answer(restored), '第一段第二段');
  });
  test('重叠刷新后重新投影上下文仍保持一份正文', () {
    final store = SessionConversationStore();
    final events = [delta(1, '甲'), delta(2, '乙')];
    store.applyLiveBatch(session: session, events: events);
    remote(store, [...events, delta(3, '丙')]);
    store.updateSessionContext(session: session);
    expect(answer(store), '甲乙丙');
    store.applyLiveBatch(session: session, events: [delta(4, '丁')]);
    remote(store, [delta(2, '乙'), delta(3, '丙'), delta(4, '丁')]);
    store.updateSessionContext(session: session);
    expect(answer(store), '甲乙丙丁');
  });
  test('完成全文之后迟到的未见增量不能污染最终答案', () {
    final store = SessionConversationStore();
    remote(store, [
      GatewayEvent(
        type: 'session-output',
        sessionId: session.id,
        timestamp: '2026-11-08T00:00:01.000Z',
        payload: {
          'eventType': 'item/completed',
          'jsonPayload': {
            'turnId': 'turn',
            'item': {
              'id': 'answer',
              'type': 'agentMessage',
              'phase': 'final_answer',
              'text': '完整答案',
            },
          },
        },
      ),
    ]);
    store.applyLiveBatch(session: session, events: [delta(1, '完整答案')]);
    expect(answer(store), '完整答案');
    expect(
      store.state.messages.singleWhere((m) => m.id == 'answer').isComplete,
      isTrue,
    );
  });
  test('一万条增量分批重叠重放保持正文准确且压缩窗口有界', () {
    final store = SessionConversationStore();
    final watch = Stopwatch()..start();
    for (var batch = 0; batch < 20; batch++) {
      final events = [
        for (var i = 0; i < 500; i++) delta(batch * 500 + i, '字'),
      ];
      store.applyLiveBatch(session: session, events: events);
      remote(store, events);
    }
    watch.stop();
    expect(answer(store), '字' * 10000);
    expect(store.state.projectionEvents, hasLength(1));
    expect(
      store.state.projectionEvents.single.compactedEventIdentities,
      hasLength(10000),
    );
    expect(store.snapshotForCache().estimatedBytes, greaterThan(5000000));
    expect(watch.elapsed, lessThan(const Duration(seconds: 10)));
    debugPrint(
      'PERF delta-replay events=10000 batches=40 elapsedMs=${watch.elapsedMilliseconds} estimatedBytes=${store.snapshotForCache().estimatedBytes}',
    );
  });

  for (final type in [
    'item/commandExecution/outputDelta',
    'item/reasoning/textDelta',
  ]) {
    test('$type 重放不重复追加', () {
      final store = SessionConversationStore();
      GatewayEvent typed(int i, String text) {
        final original = delta(i, text);
        return GatewayEvent(
          type: original.type,
          sessionId: original.sessionId,
          timestamp: original.timestamp,
          payload: {...original.payload!, 'eventType': type},
        );
      }

      final events = [typed(1, '甲'), typed(2, '乙')];
      store.applyLiveBatch(session: session, events: events);
      remote(store, [...events, typed(3, '丙')]);
      final bodies = store.state.messages
          .expand((m) => m.details ?? const <ChatMessageDetail>[])
          .map((d) => d.body);
      expect(bodies, contains('甲乙丙'));
      expect(bodies.any((body) => body.contains('甲乙甲乙')), isFalse);
    });
  }
  test('一千帧单增量重叠刷新开销保持可控', () {
    final store = SessionConversationStore();
    final watch = Stopwatch()..start();
    for (var index = 0; index < 1000; index++) {
      final event = delta(index, '字');
      store.applyLiveBatch(session: session, events: [event]);
      if (index % 10 == 0) remote(store, [event]);
    }
    watch.stop();
    expect(answer(store), '字' * 1000);
    expect(watch.elapsed, lessThan(const Duration(seconds: 5)));
    debugPrint(
      'PERF delta-single-frame frames=1000 refreshes=100 elapsedMs=${watch.elapsedMilliseconds}',
    );
  });
}
