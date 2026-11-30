import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/generated_chat_image.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/schedule_draft.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';

void main() {
  const session = RemoteSessionModel(
    id: 'session-store',
    provider: 'codex',
    title: '单一 Store 测试',
    workspacePath: '/data/project',
    status: 'running',
    command: 'codex',
    args: [],
    prompt: '初始需求',
    createdAt: '2026-09-29T00:00:00.000Z',
    lastUpdatedAt: '2026-09-29T00:10:00.000Z',
  );

  test('历史、远端和实时批次始终合并到同一消息集合', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [
        _userEvent('old-user', '历史问题', second: 1),
        _answerEvent('old-answer', '历史回答', second: 2),
      ],
      hasMoreOlderEvents: true,
      nextEventsBefore: '2026-09-29T00:00:01.000Z',
    );
    final historyIds = _visibleMessageIds(store.state.messages);

    final generation = store.beginRemoteRequest();
    expect(
      store.commitRemoteBatch(
        generation: generation,
        session: session,
        events: [
          _userEvent('new-user', '最新问题', second: 3),
          _answerEvent('new-answer', '最新回答', second: 4),
        ],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: true,
        nextEventsBefore: '2026-09-29T00:00:01.000Z',
      ),
      isTrue,
    );
    expect(
      _visibleMessageIds(store.state.messages),
      containsAll(<String>[
        ...historyIds,
        _userMessageId(second: 3),
        'new-answer',
      ]),
    );

    expect(
      store.applyLiveBatch(
        session: session,
        events: [_answerEvent('live-answer', '实时回答', second: 5)],
      ),
      isTrue,
    );
    expect(
      _visibleMessageIds(store.state.messages),
      containsAll(<String>[
        ...historyIds,
        _userMessageId(second: 3),
        'new-answer',
        'live-answer',
      ]),
    );
  });

  test('更早分页只前插并推进游标，不存在 latest/history 模式切换', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [
        _userEvent('new-user', '最新问题', second: 3),
        _answerEvent('new-answer', '最新回答', second: 4),
      ],
      hasMoreOlderEvents: true,
      nextEventsBefore: '2026-09-29T00:00:03.000Z',
    );
    final generation = store.beginOlderRequest();

    expect(
      store.prependOlderBatch(
        generation: generation,
        session: session,
        events: [
          _userEvent('old-user', '历史问题', second: 1),
          _answerEvent('old-answer', '历史回答', second: 2),
        ],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
        nextEventsBefore: null,
      ),
      isTrue,
    );

    expect(_visibleMessageIds(store.state.messages), [
      _userMessageId(second: 1),
      'old-answer',
      _userMessageId(second: 3),
      'new-answer',
    ]);
    expect(store.state.hasMoreOlderEvents, isFalse);
    expect(store.state.nextEventsBefore, isNull);
    expect(store.state.hasLoadedOlder, isTrue);
  });

  test('历史前插只物化新增事件并保留当前消息对象', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [_answerEvent('current-answer', '当前回答', second: 4)],
      hasMoreOlderEvents: true,
      nextEventsBefore: '2026-09-29T00:00:04.000Z',
    );
    final currentMessage = store.state.messages.firstWhere(
      (message) => message.id == 'current-answer',
    );
    final generation = store.beginOlderRequest();

    expect(
      store.prependOlderBatch(
        generation: generation,
        session: session,
        events: [_answerEvent('older-answer', '更早回答', second: 2)],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
      ),
      isTrue,
    );

    expect(_visibleMessageIds(store.state.messages), [
      'older-answer',
      'current-answer',
    ]);
    expect(
      identical(
        store.state.messages.firstWhere(
          (message) => message.id == 'current-answer',
        ),
        currentMessage,
      ),
      isTrue,
      reason: '历史提交不应重投影未变化的当前消息',
    );
  });

  test('远端 after 批次只物化新增事件并保留当前消息对象', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [_answerEvent('current-answer', '当前回答', second: 2)],
      hasMoreOlderEvents: false,
    );
    final currentMessage = store.state.messages.firstWhere(
      (message) => message.id == 'current-answer',
    );
    final generation = store.beginRemoteRequest();

    expect(
      store.commitRemoteBatch(
        generation: generation,
        session: session,
        events: [_answerEvent('new-answer', '新增回答', second: 4)],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
        latestEventCursor: '2026-09-29T00:00:04.000Z',
      ),
      isTrue,
    );

    expect(_visibleMessageIds(store.state.messages), [
      'current-answer',
      'new-answer',
    ]);
    expect(
      identical(
        store.state.messages.firstWhere(
          (message) => message.id == 'current-answer',
        ),
        currentMessage,
      ),
      isTrue,
      reason: 'after 对账不应重投影未变化的历史消息',
    );
  });

  test('历史 Timeline 前插仍与消息在同一 revision 提交', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [_answerEvent('current-answer', '当前回答', second: 4)],
      hasMoreOlderEvents: true,
      nextEventsBefore: '2026-09-29T00:00:04.000Z',
    );
    final generation = store.beginOlderRequest();

    expect(
      store.prependOlderBatch(
        generation: generation,
        session: session,
        events: const [],
        timeline: const AgentTimelinePage(
          items: [
            AgentTimelineItem(
              itemId: 'older-timeline',
              sessionId: 'session-store',
              kind: 'assistant-message',
              createdAt: '2026-09-29T00:00:01.000Z',
              status: 'completed',
              text: '更早 Timeline 回答',
              firstSequence: 1,
              lastSequence: 1,
            ),
          ],
        ),
        hasMoreOlderEvents: false,
      ),
      isTrue,
    );

    expect(_visibleMessageIds(store.state.messages), [
      'older-timeline',
      'current-answer',
    ]);
    expect(store.state.timeline.items.map((item) => item.itemId), [
      'older-timeline',
    ]);
  });

  test('过期请求不能覆盖新状态', () {
    final store = SessionConversationStore();
    final staleGeneration = store.beginRemoteRequest();
    final currentGeneration = store.beginRemoteRequest();

    expect(
      store.commitRemoteBatch(
        generation: staleGeneration,
        session: session,
        events: [_answerEvent('stale', '过期', second: 1)],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
      ),
      isFalse,
    );
    expect(
      store.commitRemoteBatch(
        generation: currentGeneration,
        session: session,
        events: [_answerEvent('current', '当前', second: 2)],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
      ),
      isTrue,
    );
    expect(_visibleMessageIds(store.state.messages), ['current']);
  });

  test('最近校准不会让历史请求及结束 Loading 失效', () {
    final store = SessionConversationStore();
    final olderGeneration = store.beginOlderRequest();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      session: session,
      events: [_answerEvent('recent', '最近回答', second: 4)],
      timeline: AgentTimelinePage.empty,
      hasMoreOlderEvents: true,
      nextEventsBefore: '2026-09-29T00:00:04.000Z',
    );
    expect(
      store.prependOlderBatch(
        generation: olderGeneration,
        session: session,
        events: [_answerEvent('older', '历史回答', second: 1)],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
        keepLoading: true,
      ),
      isTrue,
    );
    expect(store.finishOlderRequest(olderGeneration), isTrue);
    expect(store.state.loadingOlder, isFalse);
    expect(_visibleMessageIds(store.state.messages), ['older', 'recent']);
  });

  test('远端扫描水位可在无可展示事件时推进且不会回退', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [_answerEvent('cached-answer', '缓存回答', second: 1)],
      hasMoreOlderEvents: false,
    );
    expect(store.state.latestEventCursor, '2026-09-29T00:00:01.000Z');

    final forwardGeneration = store.beginRemoteRequest();
    expect(
      store.commitRemoteBatch(
        generation: forwardGeneration,
        session: session,
        events: const [],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
        latestEventCursor: '2026-09-29T00:00:05.000Z',
      ),
      isTrue,
    );
    expect(store.state.latestEventCursor, '2026-09-29T00:00:05.000Z');

    final staleGeneration = store.beginRemoteRequest();
    expect(
      store.commitRemoteBatch(
        generation: staleGeneration,
        session: session,
        events: const [],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
        latestEventCursor: '2026-09-29T00:00:03.000Z',
      ),
      isTrue,
    );
    expect(store.state.latestEventCursor, '2026-09-29T00:00:05.000Z');
  });

  test('连接通知不进入 Store 也不能推进已确认水位', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [_answerEvent('cached', '已有回答', second: 1)],
      hasMoreOlderEvents: false,
    );
    final before = store.state;
    expect(
      store.applyLiveBatch(
        session: session,
        events: const [
          GatewayEvent(
            type: 'gateway-ready',
            timestamp: '2026-09-29T00:00:30.000Z',
          ),
          GatewayEvent(type: 'pong', timestamp: '2026-09-29T00:00:31.000Z'),
        ],
      ),
      isFalse,
    );
    expect(identical(store.state, before), isTrue);
  });

  test('真实实时回答可以显示但不能证明离线缺口已补齐', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [_answerEvent('cached', '已有回答', second: 1)],
      hasMoreOlderEvents: false,
    );
    store.applyLiveBatch(
      session: session,
      events: [_answerEvent('live', '重连后新回答', second: 30)],
    );
    expect(_visibleMessageIds(store.state.messages), ['cached', 'live']);
    expect(store.state.latestEventCursor, '2026-09-29T00:00:01.000Z');
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      session: session,
      events: [_answerEvent('missing', '离线期间遗漏回答', second: 15)],
      timeline: AgentTimelinePage.empty,
      hasMoreOlderEvents: false,
      latestEventCursor: '2026-09-29T00:00:15.000Z',
    );
    expect(_visibleMessageIds(store.state.messages), [
      'cached',
      'missing',
      'live',
    ]);
    expect(store.state.latestEventCursor, '2026-09-29T00:00:15.000Z');
  });

  test('旧热快照校正污染游标但不清空已有消息', () {
    final old = _answerEvent('cached', '已有回答', second: 1);
    final store = SessionConversationStore();
    store.restoreSnapshot(
      SessionConversationStoreSnapshot(
        messages: const [
          ChatMessageModel(
            id: 'cached',
            type: 'assistant',
            text: '已有回答',
            timestamp: '2026-09-29T00:00:01.000Z',
            isComplete: true,
          ),
        ],
        projectionEvents: [
          old,
          const GatewayEvent(
            type: 'gateway-ready',
            timestamp: '2026-09-29T00:00:30.000Z',
          ),
        ],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: true,
        hasLoadedOlder: true,
        nextEventsBefore: old.timestamp,
        turnFileCounts: const {},
        turnFileChanges: const {},
        latestEventCursor: '2026-09-29T00:00:30.000Z',
      ),
    );
    expect(_visibleMessageIds(store.state.messages), ['cached']);
    expect(store.state.projectionEvents, [old]);
    expect(store.state.latestEventCursor, old.timestamp);
    expect(store.state.nextEventsBefore, old.timestamp);
  });

  test('乐观消息追加和移除只能通过 Store', () {
    final store = SessionConversationStore();
    const pending = ChatMessageModel(
      id: 'pending-user',
      type: 'user',
      text: '待发送需求',
      timestamp: '2026-09-29T00:00:06.000Z',
      isComplete: true,
    );

    store.appendOptimisticMessage(pending);
    expect(store.state.messages.single.id, pending.id);

    store.removeOptimisticMessage(pending.id);
    expect(store.state.messages, isEmpty);
  });

  test('详情缓存不携带在途提交占位但当前页面仍保留它们', () {
    final store = SessionConversationStore();
    store.applyLiveBatch(
      session: session,
      events: [_answerEvent('cached-answer', '已确认回答', second: 1)],
    );
    store.appendOptimisticMessages(const [
      ChatMessageModel(
        id: 'pending-user-123',
        type: 'user',
        text: '正在提交的需求',
        timestamp: '2026-09-29T00:00:02.000Z',
        isComplete: false,
      ),
      ChatMessageModel(
        id: 'pending-working-123',
        type: 'system',
        text: '正在发起新一轮需求',
        timestamp: '2026-09-29T00:00:02.000Z',
        isComplete: false,
      ),
    ]);

    final snapshot = store.snapshotForCache();
    expect(
      snapshot.messages.where((m) => m.id.startsWith('pending-')),
      isEmpty,
    );
    expect(_visibleMessageIds(snapshot.messages), ['cached-answer']);
    expect(
      store.state.messages.where((m) => m.id.startsWith('pending-')),
      hasLength(2),
    );
  });

  test('旧缓存中的提交占位恢复后不与权威用户消息重复', () {
    final store = SessionConversationStore();
    store.restoreSnapshot(
      const SessionConversationStoreSnapshot(
        messages: [
          ChatMessageModel(
            id: 'pending-user-legacy',
            type: 'user',
            text: '放宽下载限制',
            timestamp: '2026-09-29T00:00:05.000Z',
            isComplete: false,
          ),
          ChatMessageModel(
            id: 'pending-working-legacy',
            type: 'system',
            text: '正在发起新一轮需求',
            timestamp: '2026-09-29T00:00:05.000Z',
            isComplete: false,
          ),
        ],
        projectionEvents: [],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
        hasLoadedOlder: false,
        turnFileCounts: {},
        turnFileChanges: {},
      ),
    );
    store.applyLiveBatch(
      session: session,
      events: [
        GatewayEvent(
          type: 'session-user-input',
          sessionId: session.id,
          timestamp: '2026-09-29T00:00:06.000Z',
          payload: const {'prompt': '放宽下载限制'},
        ),
      ],
    );

    expect(store.state.messages.where((m) => m.isUser), hasLength(1));
    expect(
      store.state.messages.where((m) => m.id.startsWith('pending-')),
      isEmpty,
    );
    expect(store.state.messages.single.isComplete, isTrue);
  });

  test('过滤提交占位时仍保留真实流式正文和其他操作消息', () {
    final store = SessionConversationStore();
    const messages = [
      ChatMessageModel(
        id: 'assistant-streaming',
        type: 'assistant',
        text: '尚未结束的真实回答',
        timestamp: '2026-09-29T00:00:01.000Z',
        isComplete: false,
      ),
      ChatMessageModel(
        id: 'interrupt-123',
        type: 'system',
        text: '正在终止当前轮次',
        timestamp: '2026-09-29T00:00:02.000Z',
        isComplete: false,
      ),
      ChatMessageModel(
        id: 'pending-user-completed',
        type: 'user',
        text: '已完成的用户消息',
        timestamp: '2026-09-29T00:00:03.000Z',
        isComplete: true,
      ),
    ];
    store.appendOptimisticMessages(messages);
    final snapshot = store.snapshotForCache();
    expect(snapshot.messages, messages);
    final restored = SessionConversationStore()..restoreSnapshot(snapshot);
    expect(restored.state.messages, messages);
    expect(restored.state.messages.first.isComplete, isFalse);
  });

  test('实时批次原子移除占位并追加真实消息', () {
    final store = SessionConversationStore();
    store.appendOptimisticMessages(const [
      ChatMessageModel(
        id: 'pending-user',
        type: 'user',
        text: '待确认需求',
        timestamp: '2026-09-29T00:00:01.000Z',
        isComplete: false,
      ),
      ChatMessageModel(
        id: 'pending-working',
        type: 'system',
        text: '处理中',
        timestamp: '2026-09-29T00:00:02.000Z',
        isComplete: false,
      ),
    ]);
    final beforeRevision = store.state.revision;

    expect(
      store.applyLiveBatch(
        session: session,
        events: [_answerEvent('real-answer', '真实回答', second: 3)],
        removeMessageIds: const {'pending-user', 'pending-working'},
      ),
      isTrue,
    );

    expect(store.state.revision, beforeRevision + 1);
    expect(_visibleMessageIds(store.state.messages), ['real-answer']);
  });

  test('权威插话替换同文本乐观占位', () {
    final store = SessionConversationStore();
    store.appendOptimisticMessage(
      const ChatMessageModel(
        id: 'pending-user-steer',
        type: 'user',
        text: '补充这条要求',
        timestamp: '2026-09-29T00:00:05.000Z',
        isComplete: false,
      ),
    );
    final beforeRevision = store.state.revision;

    expect(
      store.applyLiveBatch(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-user-input',
            timestamp: '2026-09-29T00:00:06.000Z',
            sessionId: 'session-store',
            payload: {
              'sessionId': 'session-store',
              'prompt': '补充这条要求',
              'attachments': [
                {
                  'id': 'attachment-1',
                  'originalName': 'context.txt',
                  'mimeType': 'text/plain',
                  'size': 16,
                  'kind': 'file',
                  'relativePath': 'attachments/context.txt',
                  'absolutePath': '/tmp/context.txt',
                },
              ],
              'workspaceFileRefs': [
                {
                  'name': 'app.dart',
                  'path': 'apps/mobile/lib/app.dart',
                  'size': 120,
                  'modifiedAt': '2026-09-29T00:00:04.000Z',
                },
              ],
            },
          ),
        ],
        removeMessageIds: const {'pending-user-steer'},
      ),
      isTrue,
    );

    expect(store.state.revision, beforeRevision + 1);
    final userMessages = store.state.messages
        .where((message) => message.isUser)
        .toList(growable: false);
    expect(userMessages, hasLength(1));
    expect(userMessages.single.id, _userMessageId(second: 6));
    expect(userMessages.single.text, '补充这条要求');
    expect(userMessages.single.attachments.single.id, 'attachment-1');
    expect(
      userMessages.single.workspaceFileRefs.single.path,
      'apps/mobile/lib/app.dart',
    );
  });

  test('会话上下文刷新会移除已经不再待处理的日程草稿', () {
    final store = SessionConversationStore();
    const draft = ScheduleDraftModel(
      id: 'draft-1',
      operation: 'create',
      sourceSessionId: 'session-store',
      status: 'pending',
      createdAt: '2026-09-29T00:00:01.000Z',
      expiresAt: '2026-09-29T01:00:01.000Z',
      confirmationToken: 'confirm-draft-1',
    );

    store.updateSessionContext(
      session: session,
      pendingScheduleDrafts: const [draft],
    );
    expect(
      store.state.messages.any(
        (message) => message.id == 'schedule-draft-draft-1',
      ),
      isTrue,
    );

    store.updateSessionContext(
      session: session,
      pendingScheduleDrafts: const [],
    );
    expect(
      store.state.messages.any(
        (message) => message.id == 'schedule-draft-draft-1',
      ),
      isFalse,
    );
  });

  test('相同会话与草稿上下文重复提交不增加 revision', () {
    final store = SessionConversationStore();
    store.updateSessionContext(
      session: session,
      pendingScheduleDrafts: const [],
    );
    final revision = store.state.revision;
    final messages = store.state.messages;

    store.updateSessionContext(
      session: session,
      pendingScheduleDrafts: const [],
    );

    expect(store.state.revision, revision);
    expect(store.state.messages, same(messages));
  });

  test('图片落盘后由 Store 一次清理消息中的 Base64', () {
    final store = SessionConversationStore();
    store.appendOptimisticMessage(
      const ChatMessageModel(
        id: 'image-message',
        type: 'assistant',
        text: '图片',
        timestamp: '2026-09-29T00:00:01.000Z',
        isComplete: true,
        generatedImages: [
          GeneratedChatImageModel(
            imageId: 'image-1',
            sha256: 'abc',
            mimeType: 'image/png',
            byteSize: 3,
            relativePath: 'images/image-1.png',
            historyAvailable: true,
            base64: 'YWJj',
          ),
        ],
      ),
    );

    expect(store.markGeneratedImageCached('abc'), isTrue);
    expect(store.state.messages.single.generatedImages.single.base64, isNull);
  });

  test('Timeline、文件摘要和消息在同一 revision 提交', () {
    final store = SessionConversationStore();
    final beforeRevision = store.state.revision;
    final generation = store.beginRemoteRequest();
    final files = SessionTurnFileChangesModel(
      files: const [
        SessionChangedFileModel(
          path: 'lib/store.dart',
          status: 'modified',
          insertions: 12,
          deletions: 3,
          hasLargeDiff: false,
          summary: '统一状态',
          updatedAt: null,
        ),
      ],
      totalCount: 1,
      truncated: false,
    );

    store.commitRemoteBatch(
      generation: generation,
      session: session,
      events: const [],
      timeline: AgentTimelinePage(
        items: const [
          AgentTimelineItem(
            itemId: 'timeline-answer',
            sessionId: 'session-store',
            kind: 'assistant-message',
            createdAt: '2026-09-29T00:00:04.000Z',
            status: 'completed',
            turnId: 'turn-1',
            text: 'Timeline 回答',
            firstSequence: 1,
            lastSequence: 1,
          ),
        ],
        turnFileCounts: const {'turn-1': 1},
        turnFileChanges: {'turn-1': files},
      ),
      hasMoreOlderEvents: false,
      turnFileCounts: const {'turn-1': 1},
      turnFileChanges: {'turn-1': files},
    );

    expect(store.state.revision, beforeRevision + 2);
    expect(_visibleMessageIds(store.state.messages), ['timeline-answer']);
    expect(store.state.turnFileCounts, const {'turn-1': 1});
    expect(
      store.state.turnFileChanges['turn-1']?.files.single.path,
      'lib/store.dart',
    );
  });

  test('超过旧阈值后 Events 与 Messages 仍完整保留且快照恢复不裁剪', () {
    final store = SessionConversationStore();
    final events = [
      for (var index = 0; index < 4500; index += 1)
        _answerEvent('answer-$index', '回答 $index', second: index),
    ];

    expect(store.applyLiveBatch(session: session, events: events), isTrue);
    expect(store.state.projectionEvents, hasLength(4500));
    expect(
      store.state.messages.where((message) => message.isAssistant),
      hasLength(4500),
    );
    expect(_visibleMessageIds(store.state.messages).first, 'answer-0');
    expect(_visibleMessageIds(store.state.messages).last, 'answer-4499');

    final restored = SessionConversationStore()
      ..restoreSnapshot(store.snapshotForCache());
    expect(restored.state.projectionEvents, hasLength(4500));
    expect(
      restored.state.messages.where((message) => message.isAssistant),
      hasLength(4500),
    );
    expect(_visibleMessageIds(restored.state.messages).first, 'answer-0');
    expect(_visibleMessageIds(restored.state.messages).last, 'answer-4499');
  });

  test('快照恢复后消息与分页状态来自同一个 revision', () {
    final store = SessionConversationStore();
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      timeline: AgentTimelinePage.empty,
      session: session,
      events: [_answerEvent('cached', '缓存回答', second: 1)],
      hasMoreOlderEvents: true,
      nextEventsBefore: '2026-09-29T00:00:01.000Z',
    );
    final snapshot = store.snapshotForCache();

    final restored = SessionConversationStore()..restoreSnapshot(snapshot);
    expect(_visibleMessageIds(restored.state.messages), ['cached']);
    expect(restored.state.nextEventsBefore, snapshot.nextEventsBefore);
    expect(restored.state.revision, greaterThan(0));
  });

  test('最近 Timeline 两页提交后游标前移，已有历史边界仍可保留', () {
    final store = SessionConversationStore();
    final generation = store.beginRemoteRequest();
    AgentTimelinePage page(int sequence, String cursor) => AgentTimelinePage(
      items: [
        AgentTimelineItem(
          itemId: 'recent-$sequence',
          sessionId: session.id,
          kind: 'assistant-message',
          createdAt: DateTime.utc(
            2026,
            9,
            29,
            0,
            0,
            sequence,
          ).toIso8601String(),
          status: 'completed',
          text: '回答 $sequence',
          firstSequence: sequence,
          lastSequence: sequence,
        ),
      ],
      hasMore: true,
      nextCursor: cursor,
      latestSequence: sequence,
    );
    void commit(AgentTimelinePage incoming, {required bool replaceBoundary}) {
      expect(
        store.commitRemoteBatch(
          generation: generation,
          session: session,
          events: const [],
          timeline: incoming,
          hasMoreOlderEvents: false,
          replaceTimelineBoundary: replaceBoundary,
        ),
        isTrue,
      );
    }

    commit(page(10, 'cursor-10'), replaceBoundary: true);
    commit(page(8, 'cursor-8'), replaceBoundary: true);
    expect(store.state.timeline.nextCursor, 'cursor-8');
    expect(_visibleMessageIds(store.state.messages), ['recent-8', 'recent-10']);

    // 已向前读过的边界不应被最近校准推回，以免用户反复读取同一页。
    final olderGeneration = store.beginOlderRequest();
    store.prependOlderBatch(
      generation: olderGeneration,
      session: session,
      events: const [],
      timeline: page(2, 'cursor-2'),
      hasMoreOlderEvents: false,
    );
    commit(page(12, 'cursor-12'), replaceBoundary: false);
    expect(store.state.timeline.nextCursor, 'cursor-2');
    expect(
      store.state.messages.map((message) => message.id),
      contains('recent-2'),
    );
  });
}

List<String> _visibleMessageIds(List<ChatMessageModel> messages) => messages
    .where((message) => !message.id.startsWith('prompt-'))
    .map((message) => message.id)
    .toList(growable: false);

GatewayEvent _userEvent(String id, String prompt, {required int second}) {
  return GatewayEvent(
    type: 'session-user-input',
    timestamp: DateTime.utc(2026, 9, 29, 0, 0, second).toIso8601String(),
    sessionId: 'session-store',
    payload: {'id': id, 'sessionId': 'session-store', 'prompt': prompt},
  );
}

String _userMessageId({required int second}) {
  final timestamp = DateTime.utc(2026, 9, 29, 0, 0, second).toIso8601String();
  return 'user-session-store-$timestamp';
}

GatewayEvent _answerEvent(String id, String text, {required int second}) {
  return GatewayEvent(
    type: 'session-output',
    timestamp: DateTime.utc(2026, 9, 29, 0, 0, second).toIso8601String(),
    sessionId: 'session-store',
    payload: {
      'id': 'event-$id',
      'eventType': 'item/completed',
      'jsonPayload': {
        'turnId': 'turn-$id',
        'item': {
          'id': id,
          'type': 'agentMessage',
          'phase': 'final_answer',
          'text': text,
        },
      },
    },
  );
}
