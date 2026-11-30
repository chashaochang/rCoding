import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/services/session_event_window.dart';

GatewayEvent event(int index, {String? chunk}) {
  return GatewayEvent(
    type: 'session-output',
    sessionId: 's1',
    timestamp: '2026-07-11T00:00:00.000Z',
    payload: {
      'eventType': 'item/agentMessage/delta',
      'chunk': chunk ?? 'chunk-$index',
      'jsonPayload': {
        'threadId': 'thread-1',
        'turnId': 'turn-1',
        'itemId': 'item-1',
      },
    },
  );
}

GatewayEvent commandDelta(
  int index, {
  required String itemId,
  required String chunk,
  String eventType = 'item/commandExecution/outputDelta',
}) {
  return GatewayEvent(
    type: 'session-output',
    sessionId: 's1',
    timestamp: '2026-07-11T00:00:${index.toString().padLeft(2, '0')}.000Z',
    payload: {
      'eventType': eventType,
      'chunk': chunk,
      'jsonPayload': {
        'threadId': 'thread-1',
        'turnId': 'turn-1',
        'itemId': itemId,
        'delta': chunk,
      },
    },
  );
}

void main() {
  test('实时尾部快速合并与全量路径一致且保留旧历史对象', () {
    final current = compactHistoricalSessionEvents([
      commandDelta(1, itemId: 'old', chunk: '旧'),
      commandDelta(2, itemId: 'live', chunk: '甲'),
    ]);
    final incoming = [
      commandDelta(4, itemId: 'live', chunk: '丙'),
      commandDelta(3, itemId: 'live', chunk: '乙'),
    ];
    final fast = mergeLiveSessionEventWindow(
      currentEvents: current,
      incomingEvents: incoming,
    ).events;
    final full = mergeOlderSessionEventWindow(
      currentEvents: current,
      olderEvents: incoming,
    ).events;
    expect(fast.map((e) => e.payload), full.map((e) => e.payload));
    expect(
      fast.last.compactedEventIdentities,
      full.last.compactedEventIdentities,
    );
    expect(identical(fast.first, current.first), isTrue);
  });

  test('同毫秒及乱序重放回退完整合并，不重复追加压缩块来源', () {
    final original = commandDelta(2, itemId: 'live', chunk: '乙');
    final current = compactHistoricalSessionEvents([
      commandDelta(1, itemId: 'live', chunk: '甲'),
      original,
    ]);
    for (final incoming in [
      [original],
      [commandDelta(2, itemId: 'other', chunk: '并发')],
      [commandDelta(0, itemId: 'old', chunk: '早')],
    ]) {
      expect(isSessionEventBatchAfterWindow(current, incoming), isFalse);
      final fast = mergeLiveSessionEventWindow(
        currentEvents: current,
        incomingEvents: incoming,
      ).events;
      final full = mergeOlderSessionEventWindow(
        currentEvents: current,
        olderEvents: incoming,
      ).events;
      expect(fast.map((e) => e.payload), full.map((e) => e.payload));
    }
  });

  test('子工具同毫秒完成按嵌套 ID 和线程区分', () {
    GatewayEvent tool(String id, String thread) => GatewayEvent(
      type: 'session-subagent-output',
      sessionId: 's1',
      timestamp: 'same',
      payload: {
        'threadId': thread,
        'eventType': 'item/completed',
        'jsonPayload': {
          'item': {'id': id, 'type': 'claudeTool', 'status': 'completed'},
        },
      },
    );
    final merged = mergeSessionEventWindow(
      [tool('a', 'child')],
      [tool('a', 'child'), tool('b', 'child'), tool('a', 'other')],
      maxEvents: 10,
    );
    expect(merged, hasLength(3));
  });

  test('合并事件窗口会去重相同事件并保留同毫秒的不同增量', () {
    final first = event(1, chunk: 'alpha');
    final duplicate = event(1, chunk: 'alpha');
    final sameTimestampDifferentChunk = event(2, chunk: 'beta');

    final merged = mergeSessionEventWindow(
      [first],
      [duplicate, sameTimestampDifferentChunk],
      maxEvents: 10,
    );

    expect(merged, hasLength(2));
    expect(merged.map((item) => item.payload?['chunk']), ['alpha', 'beta']);
  });

  test('事件窗口只保留最近的有界数量', () {
    final older = List.generate(
      4,
      (index) => GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-11T00:00:0$index.000Z',
        payload: {'chunk': 'old-$index'},
      ),
    );
    final newer = List.generate(
      4,
      (index) => GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-11T00:00:1$index.000Z',
        payload: {'chunk': 'new-$index'},
      ),
    );

    final merged = mergeSessionEventWindow(older, newer, maxEvents: 5);

    expect(merged, hasLength(5));
    expect(merged.first.payload?['chunk'], 'old-3');
    expect(merged.last.payload?['chunk'], 'new-3');
  });

  test('向前阅读窗口超过上限时保留更早一侧', () {
    final older = List.generate(
      4,
      (index) => GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-11T00:00:0$index.000Z',
        payload: {'chunk': 'old-$index'},
      ),
    );
    final newer = List.generate(
      4,
      (index) => GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-11T00:00:1$index.000Z',
        payload: {'chunk': 'new-$index'},
      ),
    );

    final merged = mergeSessionEventWindow(
      older,
      newer,
      maxEvents: 5,
      retention: SessionEventWindowRetention.earliest,
    );

    expect(merged, hasLength(5));
    expect(merged.first.payload?['chunk'], 'old-0');
    expect(merged.last.payload?['chunk'], 'new-0');
  });

  test('追加事件同样遵守窗口上限', () {
    var events = <GatewayEvent>[];
    for (var index = 0; index < 8; index += 1) {
      events = appendSessionEventWindow(events, event(index), maxEvents: 3);
    }

    expect(events, hasLength(3));
    expect(events.map((item) => item.payload?['chunk']), [
      'chunk-5',
      'chunk-6',
      'chunk-7',
    ]);
  });

  test('快照与实时事件逆序合并后仍按时间排列', () {
    final live = GatewayEvent(
      type: 'session-output',
      sessionId: 's1',
      timestamp: '2026-07-11T00:00:02.000Z',
      payload: const {'chunk': 'live'},
    );
    final snapshot = GatewayEvent(
      type: 'session-output',
      sessionId: 's1',
      timestamp: '2026-07-11T00:00:01.000Z',
      payload: const {'chunk': 'snapshot'},
    );

    final merged = mergeSessionEventWindow([live], [snapshot]);

    expect(merged.map((item) => item.payload?['chunk']), ['snapshot', 'live']);
  });

  test('相同草稿事件以后到的服务端完整副本覆盖脱敏缓存', () {
    const cached = GatewayEvent(
      type: 'schedule-draft',
      sessionId: 's1',
      timestamp: '2026-08-24T00:00:00.000Z',
      payload: {
        'draft': {
          'id': 'draft-1',
          'sourceSessionId': 's1',
          'status': 'pending',
        },
      },
    );
    const authoritative = GatewayEvent(
      type: 'schedule-draft',
      sessionId: 's1',
      timestamp: '2026-08-24T00:00:00.000Z',
      payload: {
        'draft': {
          'id': 'draft-1',
          'sourceSessionId': 's1',
          'status': 'pending',
          'confirmationToken': 'hmac-v1.token',
        },
      },
    );

    final merged = mergeSessionEventWindow([cached], [authoritative]);

    expect(merged, hasLength(1));
    expect(
      ((merged.single.payload?['draft'] as Map)['confirmationToken']),
      'hmac-v1.token',
    );
  });

  test('同一毫秒的不同草稿不会被事件窗口去重', () {
    GatewayEvent draft(String id) => GatewayEvent(
      type: 'schedule-draft',
      sessionId: 's1',
      timestamp: '2026-08-24T00:00:00.000Z',
      payload: {
        'draft': {'id': id, 'sourceSessionId': 's1', 'status': 'pending'},
      },
    );

    final merged = mergeSessionEventWindow(const [], [
      draft('draft-1'),
      draft('draft-2'),
    ]);

    expect(merged, hasLength(2));
  });

  test('历史窗口合并连续命令输出增量且保留当前最新消息', () {
    final latest = GatewayEvent(
      type: 'session-output',
      sessionId: 's1',
      timestamp: '2026-07-11T00:01:00.000Z',
      payload: const {
        'eventType': 'item/completed',
        'jsonPayload': {
          'turnId': 'turn-latest',
          'item': {
            'id': 'answer-latest',
            'type': 'agentMessage',
            'phase': 'final_answer',
            'text': '最新回答',
          },
        },
      },
    );

    final result = mergeOlderSessionEventWindow(
      currentEvents: [latest],
      olderEvents: [
        commandDelta(1, itemId: 'command-1', chunk: 'A'),
        commandDelta(2, itemId: 'command-1', chunk: 'B'),
        commandDelta(3, itemId: 'command-1', chunk: 'C'),
      ],
    );

    final deltas = result.events.where(
      (item) =>
          item.payload?['eventType'] == 'item/commandExecution/outputDelta',
    );
    expect(deltas, hasLength(1));
    expect(deltas.single.payload?['chunk'], 'ABC');
    expect(((deltas.single.payload?['jsonPayload'] as Map)['delta']), 'ABC');
    expect(result.events, contains(latest));
    expect(result.trimmedLatest, isFalse);
  });

  test('历史增量只合并连续且类型与 itemId 都相同的事件', () {
    final result = compactHistoricalSessionEvents([
      commandDelta(1, itemId: 'command-1', chunk: 'A'),
      commandDelta(2, itemId: 'command-2', chunk: 'B'),
      commandDelta(3, itemId: 'command-1', chunk: 'C'),
      commandDelta(
        4,
        itemId: 'command-1',
        chunk: 'D',
        eventType: 'item/agentMessage/delta',
      ),
    ]);

    expect(result, hasLength(4));
    expect(result.map((item) => item.payload?['chunk']), ['A', 'B', 'C', 'D']);
  });

  test('历史模式超过原窗口上限仍保留全部当前最新事件', () {
    final current = List.generate(
      5,
      (index) => GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-11T00:01:0$index.000Z',
        payload: {'chunk': 'latest-$index'},
      ),
    );
    final older = List.generate(
      8,
      (index) => GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-11T00:00:0$index.000Z',
        payload: {'chunk': 'older-$index'},
      ),
    );

    final result = mergeOlderSessionEventWindow(
      currentEvents: current,
      olderEvents: older,
    );

    expect(result.events, hasLength(13));
    expect(result.events, containsAll(current));
    expect(result.events.last.payload?['chunk'], 'latest-4');
    expect(result.trimmedLatest, isFalse);
  });

  test('最新模式仍按上限保留最新一侧', () {
    final result = mergeLatestSessionEventWindow(
      currentEvents: List.generate(
        4,
        (index) => GatewayEvent(
          type: 'session-output',
          sessionId: 's1',
          timestamp: '2026-07-11T00:00:0$index.000Z',
          payload: {'chunk': 'old-$index'},
        ),
      ),
      latestEvents: List.generate(
        4,
        (index) => GatewayEvent(
          type: 'session-output',
          sessionId: 's1',
          timestamp: '2026-07-11T00:01:0$index.000Z',
          payload: {'chunk': 'new-$index'},
        ),
      ),
      maxEvents: 5,
    );

    expect(result.events, hasLength(5));
    expect(result.events.first.payload?['chunk'], 'old-3');
    expect(result.events.last.payload?['chunk'], 'new-3');
    expect(result.trimmedOlder, isTrue);
  });
}
