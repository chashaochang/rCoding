import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/generated_chat_image.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_older_batch_probe.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_projection.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';
import 'package:remote_vibecoding_mobile/services/session_live_event_batcher.dart';
import 'package:remote_vibecoding_mobile/services/session_generated_image_projection.dart';

void main() {
  const session = RemoteSessionModel(
    id: 'session-performance',
    provider: 'codex',
    title: '长会话性能测试',
    workspacePath: '/data/project',
    status: 'running',
    command: 'codex',
    args: [],
    prompt: '执行长会话测试',
    createdAt: '2026-09-29T00:00:00.000Z',
    lastUpdatedAt: '2026-09-29T01:00:00.000Z',
  );

  test('四万条 Events 分批归并后完整保留', () {
    final store = SessionConversationStore();
    final stopwatch = Stopwatch()..start();

    for (var batchStart = 0; batchStart < 40000; batchStart += 500) {
      store.applyLiveBatch(
        session: session,
        events: [
          for (var index = batchStart; index < batchStart + 500; index += 1)
            _answerEvent(index),
        ],
      );
    }
    stopwatch.stop();

    debugPrint(
      'PERF session-store events=40000 '
      'elapsedMs=${stopwatch.elapsedMilliseconds} '
      'retainedEvents=${store.state.projectionEvents.length} '
      'retainedMessages=${store.state.messages.length} '
      'estimatedBytes=${store.state.estimatedProjectionBytes}',
    );
    expect(store.state.projectionEvents, hasLength(40000));
    expect(store.state.messages, hasLength(40000));
    expect(
      store.state.messages.any((message) => message.id == 'answer-0'),
      isTrue,
    );
    expect(
      store.state.messages.any((message) => message.id == 'answer-39999'),
      isTrue,
    );
    expect(stopwatch.elapsed, lessThan(const Duration(seconds: 30)));
    final cacheStopwatch = Stopwatch()..start();
    SessionConversationStoreSnapshot? snapshot;
    for (var index = 0; index < 20; index += 1) {
      snapshot = store.snapshotForCache();
    }
    cacheStopwatch.stop();
    debugPrint(
      'PERF session-cache messages=40000 snapshots=20 '
      'elapsedMs=${cacheStopwatch.elapsedMilliseconds} '
      'retainedMessages=${snapshot!.messages.length}',
    );
    expect(snapshot.messages, hasLength(40000));
    expect(store.state.messages, hasLength(40000));
  }, timeout: const Timeout(Duration(minutes: 2)));

  test('四万条正文与同轮一千张图片归位时不逐消息扫描所有图片', () {
    final messages = <ChatMessageModel>[
      for (var index = 0; index < 1000; index++)
        ChatMessageModel(
          id: 'generated-image-turn-images-$index',
          type: 'assistant',
          text: '',
          timestamp: _timestamp(index),
          isComplete: true,
          turnId: 'turn-images',
          eventType: 'session-generated-image',
          assistantPhase: 'commentary',
          generatedImages: [
            GeneratedChatImageModel(
              imageId: '$index',
              sha256: '$index',
              mimeType: 'image/png',
              byteSize: 12,
              relativePath: '.rcodex/generated-images/$index.png',
              historyAvailable: true,
            ),
          ],
        ),
      for (var index = 0; index < 40000; index++)
        ChatMessageModel(
          id: 'body-$index',
          type: 'assistant',
          text: '过程正文 $index ${'x' * 64} ![参考图](assets/reference.png)',
          timestamp: _timestamp(index + 1000),
          isComplete: true,
          turnId: 'turn-images',
        ),
    ];
    final stopwatch = Stopwatch()..start();
    final normalized = normalizeGeneratedImageMessages(messages);
    stopwatch.stop();
    debugPrint(
      'PERF generated-image-projection messages=40000 images=1000 '
      'elapsedMs=${stopwatch.elapsedMilliseconds} retained=${normalized.length}',
    );
    expect(normalized, hasLength(41000));
    expect(normalized.last, same(messages.last));
    expect(stopwatch.elapsed, lessThan(const Duration(seconds: 5)));
  });

  test('一千条实时增量只触发一次 Store revision', () {
    final scheduled = <void Function()>[];
    final store = SessionConversationStore();
    final beforeRevision = store.state.revision;
    late final SessionLiveEventBatcher batcher;
    batcher = SessionLiveEventBatcher(
      scheduleFlush: scheduled.add,
      onFlush: (batch) {
        store.applyLiveBatch(
          session: session,
          events: batch.events,
          timeline: batch.timeline,
          removeMessageIds: batch.removeMessageIds,
        );
      },
    );

    for (var index = 0; index < 1000; index += 1) {
      batcher.addEvent(_answerEvent(index));
    }

    expect(scheduled, hasLength(1));
    scheduled.single();
    expect(batcher.debugFlushCount, 1);
    expect(store.state.revision, beforeRevision + 1);
    expect(store.state.messages, hasLength(1000));
  });

  test('无关 UI 重建复用两千条消息的轮次投影', () {
    final projection = SessionConversationProjection();
    final messages = <ChatMessageModel>[
      for (var index = 0; index < 1000; index += 1) ...[
        ChatMessageModel(
          id: 'user-$index',
          type: 'user',
          text: '问题 $index',
          timestamp: _timestamp(index * 2),
          isComplete: true,
        ),
        ChatMessageModel(
          id: 'answer-$index',
          type: 'assistant',
          text: '回答 $index',
          timestamp: _timestamp(index * 2 + 1),
          isComplete: true,
          turnId: 'turn-$index',
          assistantPhase: 'final_answer',
        ),
      ],
    ];
    final now = DateTime.utc(2026, 9, 29, 1);
    final stopwatch = Stopwatch()..start();
    List<Object>? first;

    for (var rebuild = 0; rebuild < 120; rebuild += 1) {
      final entries = projection.project(
        revision: 1,
        messages: messages,
        turnEvents: const [],
        sessionStatus: 'completed',
        now: now,
        hiddenMessageIds: const {},
      );
      first ??= entries;
      expect(identical(entries, first), isTrue);
    }
    stopwatch.stop();

    debugPrint(
      'PERF conversation-projection messages=2000 rebuilds=120 '
      'elapsedMs=${stopwatch.elapsedMilliseconds} '
      'computations=${projection.debugComputationCount}',
    );
    expect(projection.debugComputationCount, 1);
  });

  test('五页两千条历史探测不重建当前 Store', () {
    final store = SessionConversationStore();
    final beforeRevision = store.state.revision;
    final probe = SessionConversationOlderBatchProbe(
      baselineReadableMessageIds: {
        for (var index = 0; index < 2000; index += 1) 'answer-$index',
      },
      initialTimeline: AgentTimelinePage.empty,
    );
    final stopwatch = Stopwatch()..start();

    for (var pageIndex = 0; pageIndex < 5; pageIndex += 1) {
      probe.consumeEvents([
        for (var eventIndex = 0; eventIndex < 400; eventIndex += 1)
          _commandDeltaEvent(pageIndex, eventIndex),
        if (pageIndex == 4) _answerEvent(50000),
      ]);
    }
    stopwatch.stop();

    debugPrint(
      'PERF older-probe pages=5 rawEvents=2001 '
      'elapsedMs=${stopwatch.elapsedMilliseconds} '
      'newReadable=${probe.newReadableMessageIds.length}',
    );
    expect(probe.newReadableMessageIds, const {'answer-50000'});
    expect(store.state.revision, beforeRevision);
    expect(stopwatch.elapsed, lessThan(const Duration(seconds: 5)));
  });
}

GatewayEvent _answerEvent(int index) {
  return GatewayEvent(
    type: 'session-output',
    timestamp: _timestamp(index),
    sessionId: 'session-performance',
    payload: {
      'id': 'event-$index',
      'eventType': 'item/completed',
      'jsonPayload': {
        'turnId': 'turn-$index',
        'item': {
          'id': 'answer-$index',
          'type': 'agentMessage',
          'phase': 'final_answer',
          'text': '性能验证回答 $index ${'x' * 64}',
        },
      },
    },
  );
}

GatewayEvent _commandDeltaEvent(int pageIndex, int eventIndex) {
  final index = pageIndex * 400 + eventIndex;
  return GatewayEvent(
    type: 'session-output',
    timestamp: _timestamp(index),
    sessionId: 'session-performance',
    payload: {
      'eventType': 'item/commandExecution/outputDelta',
      'jsonPayload': {
        'turnId': 'turn-command-$pageIndex',
        'itemId': 'command-$pageIndex-$eventIndex',
        'delta': 'x' * 256,
      },
    },
  );
}

String _timestamp(int offset) {
  return DateTime.utc(
    2026,
    9,
    29,
  ).add(Duration(milliseconds: offset)).toIso8601String();
}
