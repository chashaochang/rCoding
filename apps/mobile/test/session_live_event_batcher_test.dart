import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/services/session_live_event_batcher.dart';

void main() {
  test('一帧内一千个事件只调度和提交一次', () {
    final scheduled = <void Function()>[];
    final batches = <SessionLiveEventBatch>[];
    final batcher = SessionLiveEventBatcher(
      scheduleFlush: scheduled.add,
      onFlush: batches.add,
    );

    for (var index = 0; index < 1000; index += 1) {
      batcher.addEvent(_event(index));
    }

    expect(scheduled, hasLength(1));
    expect(batches, isEmpty);
    scheduled.single();
    expect(batches, hasLength(1));
    expect(batches.single.events, hasLength(1000));
    expect(batcher.debugFlushCount, 1);
  });

  test('Events、Timeline 和占位移除在同一批次交付', () {
    final scheduled = <void Function()>[];
    late SessionLiveEventBatch batch;
    final batcher = SessionLiveEventBatcher(
      scheduleFlush: scheduled.add,
      onFlush: (value) => batch = value,
    );

    batcher
      ..addEvent(_event(1))
      ..addTimeline(
        const AgentTimelinePage(
          items: [
            AgentTimelineItem(
              itemId: 'timeline-1',
              sessionId: 'session-batcher',
              kind: 'assistant-message',
              createdAt: '2026-09-29T00:00:01.000Z',
              text: 'Timeline',
              firstSequence: 1,
              lastSequence: 1,
            ),
          ],
          latestSequence: 1,
        ),
      )
      ..removeMessage('pending-user')
      ..removeMessage('pending-working');

    expect(scheduled, hasLength(1));
    scheduled.single();
    expect(batch.events.single.payload?['index'], 1);
    expect(batch.timeline.items.single.itemId, 'timeline-1');
    expect(batch.removeMessageIds, {'pending-user', 'pending-working'});
  });

  test('主动冲刷后已排队的帧回调不会重复提交', () {
    final scheduled = <void Function()>[];
    final batches = <SessionLiveEventBatch>[];
    final batcher = SessionLiveEventBatcher(
      scheduleFlush: scheduled.add,
      onFlush: batches.add,
    );

    batcher.addEvent(_event(1));
    batcher.flushNow();
    scheduled.single();

    expect(batches, hasLength(1));
    expect(batcher.debugFlushCount, 1);
  });
}

GatewayEvent _event(int index) {
  return GatewayEvent(
    type: 'session-output',
    timestamp: DateTime.utc(2026, 9, 29, 0, 0, index % 60).toIso8601String(),
    sessionId: 'session-batcher',
    payload: {'index': index},
  );
}
