import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';
import 'package:remote_vibecoding_mobile/services/session_detail_cache_service.dart';

void main() {
  RemoteSessionModel session(String id) {
    return RemoteSessionModel(
      id: id,
      provider: 'codex',
      title: '会话 $id',
      workspacePath: '/tmp',
      status: 'running',
      command: 'codex',
      args: const [],
      prompt: '任务',
      createdAt: '2026-06-13T00:00:00.000Z',
      lastUpdatedAt: '2026-06-13T00:00:00.000Z',
    );
  }

  SessionDetailCacheEntry entry(String id, int count) {
    return SessionDetailCacheEntry(
      session: session(id),
      approvals: const [],
      inputRequests: const [],
      conversation: SessionConversationStoreSnapshot(
        messages:
            List.generate(
                  count,
                  (index) => GatewayEvent(
                    type: 'assistant',
                    timestamp:
                        '2026-06-13T00:00:${(index % 60).toString().padLeft(2, '0')}.000Z',
                    sessionId: id,
                    payload: {'index': index},
                  ),
                )
                .map(
                  (event) => ChatMessageModel(
                    id: 'message-${event.payload!['index']}',
                    type: 'assistant',
                    text: '内容 ${event.payload!['index']}',
                    timestamp: event.timestamp,
                    isComplete: true,
                  ),
                )
                .toList(growable: false),
        projectionEvents: List.generate(
          count,
          (index) => GatewayEvent(
            type: 'session-output',
            timestamp:
                '2026-06-13T00:00:${(index % 60).toString().padLeft(2, '0')}.000Z',
            sessionId: id,
            payload: {'index': index},
          ),
        ),
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: true,
        hasLoadedOlder: false,
        nextEventsBefore: '2026-06-13T00:00:00.000Z',
        turnFileCounts: const {},
        turnFileChanges: const {},
      ),
      showRawEvents: false,
    );
  }

  test('最多保留 5 个完整会话且不在缓存层二次裁剪', () {
    final cache = SessionDetailCacheService();

    for (var index = 0; index < 6; index += 1) {
      cache.put('space-a', 'session-$index', entry('session-$index', 700));
    }

    expect(cache.get('space-a', 'session-0'), isNull);
    final cached = cache.get('space-a', 'session-5');
    expect(cached, isNotNull);
    expect(cached!.conversation.projectionEvents.length, 700);
    expect(cached.conversation.messages.length, 700);
    expect(cached.conversation.projectionEvents.first.payload?['index'], 0);
    expect(cached.conversation.nextEventsBefore, '2026-06-13T00:00:00.000Z');
  });

  test('相同会话 ID 在不同空间不会串缓存', () {
    final cache = SessionDetailCacheService();
    cache.put('space-a', 'shared', entry('space-a-session', 1));
    cache.put('space-b', 'shared', entry('space-b-session', 1));

    expect(cache.get('space-a', 'shared')?.session.id, 'space-a-session');
    expect(cache.get('space-b', 'shared')?.session.id, 'space-b-session');
  });

  test('热快照原子保留 Timeline、文件摘要和分页边界', () {
    final cache = SessionDetailCacheService();
    final fileChanges = SessionTurnFileChangesModel(
      files: const [
        SessionChangedFileModel(
          path: 'lib/session_cache.dart',
          status: 'modified',
          insertions: 8,
          deletions: 2,
          hasLargeDiff: false,
          summary: '保留会话快照',
          updatedAt: null,
        ),
      ],
      totalCount: 1,
      truncated: false,
    );
    final timeline = AgentTimelinePage(
      items: const [
        AgentTimelineItem(
          itemId: 'timeline-a',
          sessionId: 'session-hot',
          kind: 'assistant-message',
          createdAt: '2026-09-29T01:00:00.000Z',
          turnId: 'turn-a',
          text: '缓存中的 Timeline 回复',
          firstSequence: 1,
          lastSequence: 1,
        ),
      ],
      hasMore: true,
      nextCursor: 'timeline-before-a',
      latestSequence: 1,
      turnFileCounts: const {'turn-a': 1},
      turnFileChanges: {'turn-a': fileChanges},
    );

    cache.put(
      'space-hot',
      'session-hot',
      SessionDetailCacheEntry(
        session: session('session-hot'),
        approvals: const [],
        inputRequests: const [],
        conversation: SessionConversationStoreSnapshot(
          messages: const [],
          projectionEvents: const [],
          timeline: timeline,
          hasMoreOlderEvents: true,
          hasLoadedOlder: true,
          nextEventsBefore: '2026-09-29T00:59:59.000Z',
          turnFileCounts: const {'turn-a': 1},
          turnFileChanges: {'turn-a': fileChanges},
        ),
        showRawEvents: false,
      ),
    );

    final cached = cache.get('space-hot', 'session-hot')!;
    expect(cached.conversation.hasLoadedOlder, isTrue);
    expect(cached.conversation.timeline.items.single.itemId, 'timeline-a');
    expect(cached.conversation.timeline.nextCursor, 'timeline-before-a');
    expect(
      cached.conversation.turnFileChanges['turn-a']?.files.single.path,
      'lib/session_cache.dart',
    );
  });

  test('超过总预算时淘汰整个最旧会话', () {
    final cache = SessionDetailCacheService(
      sessionLimit: 5,
      cacheByteLimit: 1800,
    );

    cache.put('space-budget', 'session-old', entry('session-old', 4));
    cache.put('space-budget', 'session-new', entry('session-new', 4));

    expect(cache.get('space-budget', 'session-old'), isNull);
    expect(cache.get('space-budget', 'session-new'), isNotNull);
  });
}
