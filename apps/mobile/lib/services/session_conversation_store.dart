import 'dart:convert';

import '../models/agent_timeline_item.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/remote_session.dart';
import '../models/schedule_draft.dart';
import '../models/session_change.dart';
import 'agent_timeline_message_mapper.dart';
import 'agent_timeline_window.dart';
import 'session_conversation_event_policy.dart';
import 'session_event_message_mapper.dart';
import 'session_event_window.dart';
import 'session_generated_image_projection.dart';
import 'session_plan_message.dart';
import '../utils/json_value_equality.dart';

bool _isTransientSubmissionMessage(ChatMessageModel message) {
  return !message.isComplete &&
      (message.id.startsWith('pending-user-') ||
          message.id.startsWith('pending-working-'));
}

/// 可跨详情页生命周期保存的唯一会话流水快照。
///
/// 消息、事件投影、Timeline、分页游标和文件摘要必须作为一个整体恢复，禁止缓存层
/// 再分别保存 messages/window 两份可能互相覆盖的数据。
class SessionConversationStoreSnapshot {
  const SessionConversationStoreSnapshot({
    required this.messages,
    required this.projectionEvents,
    required this.timeline,
    required this.hasMoreOlderEvents,
    required this.hasLoadedOlder,
    this.nextEventsBefore,
    required this.turnFileCounts,
    required this.turnFileChanges,
    this.latestEventCursor,
    this.hasConfirmedEventCursor = false,
  });

  final List<ChatMessageModel> messages;
  final List<GatewayEvent> projectionEvents;
  final AgentTimelinePage timeline;
  final bool hasMoreOlderEvents;
  final bool hasLoadedOlder;
  final String? nextEventsBefore;
  final Map<String, int> turnFileCounts;
  final Map<String, SessionTurnFileChangesModel> turnFileChanges;
  final String? latestEventCursor;
  final bool hasConfirmedEventCursor;

  int get estimatedBytes {
    var total = 0;
    for (final event in projectionEvents) {
      total += _estimatedEventBytes(event);
    }
    for (final message in messages) {
      total += _estimatedMessageBytes(message);
    }
    for (final item in timeline.items) {
      total += _estimatedTimelineItemBytes(item);
    }
    return total;
  }
}

/// 会话流水的单一不可变状态。
///
/// 页面只读取该快照；Gateway、WebSocket 和乐观消息只能调用 Store Action，
/// 不能再在页面里各自维护一份消息列表。
class SessionConversationStoreState {
  const SessionConversationStoreState({
    required this.messages,
    required this.projectionEvents,
    required this.estimatedProjectionBytes,
    required this.timeline,
    required this.hasMoreOlderEvents,
    required this.nextEventsBefore,
    required this.loadingOlder,
    required this.hasLoadedOlder,
    required this.olderError,
    required this.turnFileCounts,
    required this.turnFileChanges,
    required this.latestEventCursor,
    required this.revision,
    required this.requestGeneration,
  });

  const SessionConversationStoreState.empty()
    : messages = const [],
      projectionEvents = const [],
      estimatedProjectionBytes = 0,
      timeline = AgentTimelinePage.empty,
      hasMoreOlderEvents = false,
      nextEventsBefore = null,
      loadingOlder = false,
      hasLoadedOlder = false,
      olderError = null,
      turnFileCounts = const {},
      turnFileChanges = const {},
      latestEventCursor = null,
      revision = 0,
      requestGeneration = 0;

  final List<ChatMessageModel> messages;
  final List<GatewayEvent> projectionEvents;
  final int estimatedProjectionBytes;
  final AgentTimelinePage timeline;
  final bool hasMoreOlderEvents;
  final String? nextEventsBefore;
  final bool loadingOlder;
  final bool hasLoadedOlder;
  final String? olderError;
  final Map<String, int> turnFileCounts;
  final Map<String, SessionTurnFileChangesModel> turnFileChanges;
  final String? latestEventCursor;
  final int revision;
  final int requestGeneration;

  bool get canLoadOlderEvents =>
      hasMoreOlderEvents && (nextEventsBefore?.trim().isNotEmpty ?? false);

  bool get canLoadOlderTimeline =>
      timeline.hasMore && (timeline.nextCursor?.trim().isNotEmpty ?? false);

  bool get canLoadOlder => canLoadOlderEvents || canLoadOlderTimeline;
}

class SessionConversationStore {
  SessionConversationStore({
    this.maxTimelineItems = AgentTimelineWindow.maxItems,
    this.maxTimelineBytes = AgentTimelineWindow.maxBytes,
  });

  final int maxTimelineItems;
  final int maxTimelineBytes;
  final Expando<int> _eventByteEstimates = Expando<int>(
    'session-conversation-event-bytes',
  );
  final SessionEventMessageMapper _messageMapper =
      const SessionEventMessageMapper();
  final AgentTimelineMessageMapper _timelineMessageMapper =
      const AgentTimelineMessageMapper();
  Map<String, dynamic>? _lastContextSessionKey;
  List<Object?>? _lastContextDraftsKey;
  List<GatewayEvent>? _lastContextProjectionEvents;
  AgentTimelinePage? _lastContextTimeline;

  SessionConversationStoreState _state =
      const SessionConversationStoreState.empty();
  int _olderRequestGeneration = 0;

  SessionConversationStoreState get state => _state;

  SessionConversationStoreSnapshot snapshotForCache() {
    return SessionConversationStoreSnapshot(
      // 提交占位只属于当前页面；缓存不能保存失去请求 ID/水位的“生成中”消息。
      messages: List.unmodifiable(
        _state.messages.where(
          (message) => !_isTransientSubmissionMessage(message),
        ),
      ),
      projectionEvents: _state.projectionEvents,
      timeline: _state.timeline,
      hasMoreOlderEvents: _state.hasMoreOlderEvents,
      hasLoadedOlder: _state.hasLoadedOlder,
      nextEventsBefore: _state.nextEventsBefore,
      turnFileCounts: _state.turnFileCounts,
      turnFileChanges: _state.turnFileChanges,
      latestEventCursor: _state.latestEventCursor,
      hasConfirmedEventCursor: true,
    );
  }

  void restoreSnapshot(SessionConversationStoreSnapshot snapshot) {
    final projectionEvents = _normalizeProjectionEvents(
      snapshot.projectionEvents,
    );
    final boundedTimeline = AgentTimelineWindow.mergeLatestPage(
      AgentTimelinePage.empty,
      snapshot.timeline,
      maxItems: maxTimelineItems,
      maxBytes: maxTimelineBytes,
    );
    final normalizedCursor = snapshot.nextEventsBefore?.trim();
    final canLoadOlder =
        snapshot.hasMoreOlderEvents && normalizedCursor?.isNotEmpty == true;
    // 旧缓存曾把图片并入回答；用缓存自带事件恢复原生成位置，不增加网络读取。
    final restoredMessages = _messageMapper.applyEvents(
      currentMessages: snapshot.messages
          .where((message) => !_isTransientSubmissionMessage(message))
          .toList(growable: false),
      events: projectionEvents.events.where(
        (event) => event.type == 'session-generated-image',
      ),
    );
    _state = SessionConversationStoreState(
      // 同时兼容旧版本已经写入的占位；权威消息和助手流式正文不受影响。
      messages: List.unmodifiable(
        _normalizeMessages(restoredMessages, boundedTimeline),
      ),
      projectionEvents: projectionEvents.events,
      estimatedProjectionBytes: projectionEvents.bytes,
      timeline: boundedTimeline,
      hasMoreOlderEvents: canLoadOlder,
      nextEventsBefore: canLoadOlder ? normalizedCursor : null,
      loadingOlder: false,
      hasLoadedOlder: snapshot.hasLoadedOlder,
      olderError: null,
      turnFileCounts: Map.unmodifiable(snapshot.turnFileCounts),
      turnFileChanges: Map.unmodifiable(snapshot.turnFileChanges),
      latestEventCursor: snapshot.hasConfirmedEventCursor
          ? snapshot.latestEventCursor
          : conservativeSessionEventCursor(projectionEvents.events),
      revision: _state.revision + 1,
      requestGeneration: _state.requestGeneration,
    );
  }

  int beginRemoteRequest() {
    final generation = _state.requestGeneration + 1;
    _state = _stateWith(
      requestGeneration: generation,
      revision: _state.revision + 1,
    );
    return generation;
  }

  int beginOlderRequest() {
    if (_state.loadingOlder) {
      return _olderRequestGeneration;
    }
    // 历史与最近页校准各自校验迟到结果，但只写同一个 Store；
    // 最近请求不能使在途历史失效，否则其 Loading 也永远无法结束。
    final generation = ++_olderRequestGeneration;
    _state = _stateWith(
      loadingOlder: true,
      olderError: null,
      revision: _state.revision + 1,
    );
    return generation;
  }

  bool isCurrentRequest(int generation) =>
      generation == _state.requestGeneration;

  bool isCurrentOlderRequest(int generation) =>
      generation == _olderRequestGeneration && _state.loadingOlder;

  bool commitRemoteBatch({
    required int generation,
    required RemoteSessionModel session,
    required List<GatewayEvent> events,
    required AgentTimelinePage timeline,
    required bool hasMoreOlderEvents,
    String? nextEventsBefore,
    String? latestEventCursor,
    Set<String> removeMessageIds = const {},
    List<ScheduleDraftModel> pendingScheduleDrafts = const [],
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
    bool advanceLatestEventCursor = true,
    bool replaceHistoryBoundary = false,
    bool replaceTimelineBoundary = false,
  }) {
    if (!isCurrentRequest(generation)) {
      return false;
    }
    events = events
        .where(
          (event) => isSessionConversationEvent(event, sessionId: session.id),
        )
        .toList(growable: false);
    final hadConversation =
        _state.messages.isNotEmpty || _state.projectionEvents.isNotEmpty;
    final batch = hadConversation
        ? _projectIncrementalRemoteBatch(
            incomingEvents: events,
            incomingTimeline: timeline,
            removeMessageIds: removeMessageIds,
            replaceTimelineBoundary: replaceTimelineBoundary,
          )
        : _projectMergedBatch(
            session: session,
            incomingEvents: events,
            incomingTimeline: timeline,
            pendingScheduleDrafts: pendingScheduleDrafts,
            replaceTimelineBoundary: replaceTimelineBoundary,
          );
    final incomingCursor = nextEventsBefore?.trim();
    final keepCurrentBoundary =
        !replaceHistoryBoundary &&
        hadConversation &&
        _state.nextEventsBefore?.trim().isNotEmpty == true;
    final effectiveCursor = keepCurrentBoundary
        ? _state.nextEventsBefore
        : incomingCursor;
    final effectiveHasMore = keepCurrentBoundary
        ? _state.hasMoreOlderEvents
        : hasMoreOlderEvents;
    final canLoadOlder =
        effectiveHasMore && effectiveCursor?.trim().isNotEmpty == true;
    final files = _mergeFiles(
      timeline: batch.timeline,
      incomingCounts: turnFileCounts,
      incomingChanges: turnFileChanges,
    );
    final messages = hadConversation || removeMessageIds.isEmpty
        ? batch.messages
        : List<ChatMessageModel>.unmodifiable(
            batch.messages.where(
              (message) => !removeMessageIds.contains(message.id),
            ),
          );
    // 服务端尾部水位可能包含被 UI 过滤的内部事件，保留它用于热快照观测；
    // 最近两页校准不再以此水位自动回填历史。
    final nextLatestEventCursor = advanceLatestEventCursor
        ? _advanceLatestCursorCandidate(
            _advanceLatestCursor(_state.latestEventCursor, events),
            latestEventCursor,
          )
        : _state.latestEventCursor;
    _state = SessionConversationStoreState(
      messages: messages,
      projectionEvents: batch.events.events,
      estimatedProjectionBytes: batch.events.bytes,
      timeline: _timelineWithFiles(batch.timeline, files),
      hasMoreOlderEvents: canLoadOlder,
      nextEventsBefore: canLoadOlder ? effectiveCursor?.trim() : null,
      loadingOlder: _state.loadingOlder,
      hasLoadedOlder: _state.hasLoadedOlder,
      olderError: _state.olderError,
      turnFileCounts: files.counts,
      turnFileChanges: files.changes,
      latestEventCursor: nextLatestEventCursor,
      revision: _state.revision + 1,
      requestGeneration: generation,
    );
    return true;
  }

  bool prependOlderBatch({
    required int generation,
    required RemoteSessionModel session,
    required List<GatewayEvent> events,
    required AgentTimelinePage timeline,
    required bool hasMoreOlderEvents,
    String? nextEventsBefore,
    bool updateEventCursor = true,
    bool updateTimelineCursor = true,
    bool keepLoading = false,
    String? error,
    List<ScheduleDraftModel> pendingScheduleDrafts = const [],
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
  }) {
    if (!isCurrentOlderRequest(generation)) {
      return false;
    }
    events = events
        .where(
          (event) => isSessionConversationEvent(event, sessionId: session.id),
        )
        .toList(growable: false);
    final mergedRawEvents = mergeOlderSessionEventWindow(
      currentEvents: _state.projectionEvents,
      olderEvents: events,
    ).events;
    final projectionEvents = _measureNormalizedProjectionEvents(
      mergedRawEvents,
    );
    final incomingMessages = _messageMapper.applyEvents(
      currentMessages: const [],
      events: _orderedEvents(events),
    );
    var messages = _mergeMessages(_state.messages, incomingMessages);
    final mergedTimeline = updateTimelineCursor
        ? AgentTimelineWindow.prependOlderPage(
            _state.timeline,
            timeline,
            maxItems: maxTimelineItems,
            maxBytes: maxTimelineBytes,
          )
        : _state.timeline;
    if (updateTimelineCursor && mergedTimeline.items.isNotEmpty) {
      messages = _timelineMessageMapper.mergeTimelineItems(
        messages,
        mergedTimeline.items,
      );
    }
    messages = _normalizeMessages(messages, mergedTimeline);
    final normalizedCursor = nextEventsBefore?.trim();
    final cursorAdvanced = updateEventCursor
        ? _isCursorStrictlyOlder(
            current: _state.nextEventsBefore,
            next: normalizedCursor,
          )
        : true;
    final canLoadOlder = updateEventCursor
        ? hasMoreOlderEvents &&
              normalizedCursor?.isNotEmpty == true &&
              cursorAdvanced
        : _state.hasMoreOlderEvents;
    final effectiveCursor = updateEventCursor
        ? (canLoadOlder ? normalizedCursor : null)
        : _state.nextEventsBefore;
    final files = _mergeFiles(
      timeline: mergedTimeline,
      incomingCounts: turnFileCounts,
      incomingChanges: turnFileChanges,
    );
    _state = SessionConversationStoreState(
      messages: List.unmodifiable(messages),
      projectionEvents: projectionEvents.events,
      estimatedProjectionBytes: projectionEvents.bytes,
      timeline: _timelineWithFiles(mergedTimeline, files),
      hasMoreOlderEvents: canLoadOlder,
      nextEventsBefore: effectiveCursor,
      loadingOlder: keepLoading,
      hasLoadedOlder: true,
      olderError: error,
      turnFileCounts: files.counts,
      turnFileChanges: files.changes,
      latestEventCursor: _state.latestEventCursor,
      revision: _state.revision + 1,
      requestGeneration: _state.requestGeneration,
    );
    return true;
  }

  bool finishOlderRequest(int generation) {
    if (!isCurrentOlderRequest(generation)) {
      return false;
    }
    _state = _stateWith(
      loadingOlder: false,
      hasLoadedOlder: true,
      revision: _state.revision + 1,
    );
    return true;
  }

  bool failOlderRequest(int generation, String error) {
    if (!isCurrentOlderRequest(generation)) {
      return false;
    }
    _state = _stateWith(
      loadingOlder: false,
      hasLoadedOlder: true,
      olderError: error,
      revision: _state.revision + 1,
    );
    return true;
  }

  bool applyLiveBatch({
    required RemoteSessionModel session,
    List<GatewayEvent> events = const [],
    AgentTimelinePage timeline = AgentTimelinePage.empty,
    Set<String> removeMessageIds = const {},
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
  }) {
    events = events
        .where(
          (event) => isSessionConversationEvent(event, sessionId: session.id),
        )
        .toList(growable: false);
    if (events.isEmpty &&
        timeline.items.isEmpty &&
        removeMessageIds.isEmpty &&
        turnFileCounts.isEmpty &&
        turnFileChanges.isEmpty) {
      return false;
    }

    final orderedAppend = isSessionEventBatchAfterWindow(
      _state.projectionEvents,
      events,
    );
    final mergedRawEvents = mergeLiveSessionEventWindow(
      currentEvents: _state.projectionEvents,
      incomingEvents: events,
    ).events;
    final projectionEvents = _measureNormalizedProjectionEvents(
      mergedRawEvents,
    );
    // 权威事件必须在乐观占位移除后的消息集合上投影。否则同文本用户插话会先被
    // 去重逻辑判为已存在，随后占位又被删除，最终两条消息都无法保留。
    final baseMessages = removeMessageIds.isEmpty
        ? _state.messages
        : _state.messages
              .where((message) => !removeMessageIds.contains(message.id))
              .toList(growable: false);
    var messages = _messageMapper.applyEvents(
      currentMessages: baseMessages,
      events: _orderedEvents(
        // 有序追加免扫旧历史，仍保留本批内部的重复 delta 检测。
        filterReplayedSessionDeltas(
          orderedAppend ? const [] : _state.projectionEvents,
          events,
        ),
      ),
    );
    final mergedTimeline = AgentTimelineWindow.mergeLivePage(
      _state.timeline,
      timeline,
      maxItems: maxTimelineItems,
      maxBytes: maxTimelineBytes,
    );
    if (timeline.items.isNotEmpty) {
      messages = _timelineMessageMapper.mergeTimelineItems(
        messages,
        _timelineUpdatesForProjection(timeline.items, mergedTimeline),
      );
    }
    messages = _normalizeMessages(messages, mergedTimeline);
    final files = _mergeFiles(
      timeline: mergedTimeline,
      incomingCounts: turnFileCounts,
      incomingChanges: turnFileChanges,
    );
    _state = SessionConversationStoreState(
      messages: List.unmodifiable(messages),
      projectionEvents: projectionEvents.events,
      estimatedProjectionBytes: projectionEvents.bytes,
      timeline: _timelineWithFiles(mergedTimeline, files),
      hasMoreOlderEvents: _state.hasMoreOlderEvents,
      nextEventsBefore: _state.nextEventsBefore,
      loadingOlder: _state.loadingOlder,
      hasLoadedOlder: _state.hasLoadedOlder,
      olderError: _state.olderError,
      turnFileCounts: files.counts,
      turnFileChanges: files.changes,
      // 仅作为已观测尾部时间；最近校准不再维护完整离线区间。
      latestEventCursor: _state.latestEventCursor,
      revision: _state.revision + 1,
      requestGeneration: _state.requestGeneration,
    );
    return true;
  }

  void appendOptimisticMessage(ChatMessageModel message) {
    appendOptimisticMessages([message]);
  }

  void appendOptimisticMessages(Iterable<ChatMessageModel> messages) {
    final incoming = messages.toList(growable: false);
    if (incoming.isEmpty) {
      return;
    }
    final merged = _mergeMessages(_state.messages, incoming);
    _state = _stateWith(
      messages: List.unmodifiable(_ensureMessagesOrdered(merged)),
      revision: _state.revision + 1,
    );
  }

  void removeOptimisticMessage(String messageId) {
    final messages = _state.messages
        .where((message) => message.id != messageId)
        .toList(growable: false);
    if (messages.length == _state.messages.length) {
      return;
    }
    _state = _stateWith(
      messages: List.unmodifiable(messages),
      revision: _state.revision + 1,
    );
  }

  void removeMessagesWhere(bool Function(ChatMessageModel message) predicate) {
    final messages = _state.messages
        .where((message) => !predicate(message))
        .toList(growable: false);
    if (messages.length == _state.messages.length) {
      return;
    }
    _state = _stateWith(
      messages: List.unmodifiable(messages),
      revision: _state.revision + 1,
    );
  }

  /// 会话状态或待确认日程变化时，仅重新投影受上下文影响的消息。
  ///
  /// `pendingScheduleDrafts == null` 表示本次没有拿到权威草稿列表；空列表则表示
  /// 服务端确认当前没有待处理草稿，必须移除旧的待处理卡片。
  void updateSessionContext({
    required RemoteSessionModel session,
    List<ScheduleDraftModel>? pendingScheduleDrafts,
  }) {
    // 用结构化深比较代替 jsonEncode 字符串比较，避免每次上下文更新都编码整份会话。
    final sessionKey = session.toJson();
    final List<Object?>? draftsKey = pendingScheduleDrafts
        ?.map(_scheduleDraftContextValue)
        .toList(growable: false);
    if (jsonValueEquals(_lastContextSessionKey, sessionKey) &&
        jsonValueEquals(_lastContextDraftsKey, draftsKey) &&
        identical(_lastContextProjectionEvents, _state.projectionEvents) &&
        identical(_lastContextTimeline, _state.timeline)) {
      return;
    }

    var projected = _messageMapper.buildMessages(
      session: session,
      events: _state.projectionEvents,
      pendingScheduleDrafts: pendingScheduleDrafts ?? const [],
    );
    if (_state.timeline.items.isNotEmpty) {
      projected = _timelineMessageMapper.mergeTimelineItems(
        projected,
        _state.timeline.items,
      );
    }

    var retained = _state.messages;
    if (pendingScheduleDrafts != null) {
      final pendingIds = pendingScheduleDrafts
          .where((draft) => draft.isPending && draft.id.isNotEmpty)
          .map((draft) => 'schedule-draft-${draft.id}')
          .toSet();
      retained = retained
          .where(
            (message) =>
                !message.isScheduleDraft ||
                !(message.scheduleDraft?.isPending ?? false) ||
                pendingIds.contains(message.id),
          )
          .toList(growable: false);
      projected = projected
          .where(
            (message) =>
                !message.isScheduleDraft ||
                !(message.scheduleDraft?.isPending ?? false) ||
                pendingIds.contains(message.id),
          )
          .toList(growable: false);
    }

    final messages = _normalizeMessages(
      _mergeMessages(retained, projected),
      _state.timeline,
    );
    _state = _stateWith(
      messages: List.unmodifiable(messages),
      revision: _state.revision + 1,
    );
    // 只缓存轻量上下文指纹和当前投影对象身份；Events/Timeline 一旦换批，
    // identity 会自然失效，不需要扫描整段历史判断是否应重新投影。
    _lastContextSessionKey = sessionKey;
    _lastContextDraftsKey = draftsKey;
    _lastContextProjectionEvents = _state.projectionEvents;
    _lastContextTimeline = _state.timeline;
  }

  /// 图片写入本地缓存后去掉消息中的 Base64，避免热缓存重复占用大块内存。
  bool markGeneratedImageCached(String sha256) {
    final normalizedSha = sha256.trim();
    if (normalizedSha.isEmpty) {
      return false;
    }
    var messagesChanged = false;
    final messages = _state.messages
        .map((message) {
          var messageChanged = false;
          final images = message.generatedImages
              .map((image) {
                if (image.sha256 == normalizedSha && image.base64 != null) {
                  messagesChanged = true;
                  messageChanged = true;
                  return image.withoutBase64();
                }
                return image;
              })
              .toList(growable: false);
          return messageChanged
              ? message.copyWith(generatedImages: images)
              : message;
        })
        .toList(growable: false);
    var eventsChanged = false;
    final projectionEvents = _state.projectionEvents
        .map((event) {
          if (event.type != 'session-generated-image' ||
              event.payload?['sha256']?.toString() != normalizedSha ||
              event.payload?['base64'] == null) {
            return event;
          }
          eventsChanged = true;
          final payload = Map<String, dynamic>.from(event.payload!)
            ..remove('base64');
          return GatewayEvent(
            type: event.type,
            timestamp: event.timestamp,
            sessionId: event.sessionId,
            payload: payload,
          );
        })
        .toList(growable: false);
    if (!messagesChanged && !eventsChanged) {
      return false;
    }
    final normalizedEvents = eventsChanged
        ? _measureNormalizedProjectionEvents(projectionEvents)
        : _ProjectionEvents(
            _state.projectionEvents,
            _state.estimatedProjectionBytes,
          );
    _state = _stateWith(
      messages: List.unmodifiable(messages),
      projectionEvents: normalizedEvents.events,
      estimatedProjectionBytes: normalizedEvents.bytes,
      revision: _state.revision + 1,
    );
    return true;
  }

  _ProjectedBatch _projectIncrementalRemoteBatch({
    required List<GatewayEvent> incomingEvents,
    required AgentTimelinePage incomingTimeline,
    required Set<String> removeMessageIds,
    required bool replaceTimelineBoundary,
  }) {
    final mergedRawEvents = mergeOlderSessionEventWindow(
      currentEvents: _state.projectionEvents,
      olderEvents: incomingEvents,
    ).events;
    final projectionEvents = _measureNormalizedProjectionEvents(
      mergedRawEvents,
    );
    // 远端校准只消费本批新增/更新事件，保留未变化的历史消息对象，
    // 避免完整 Events 重投影；乐观占位先移除，再接收权威用户消息。
    final baseMessages = removeMessageIds.isEmpty
        ? _state.messages
        : _state.messages
              .where((message) => !removeMessageIds.contains(message.id))
              .toList(growable: false);
    var messages = _messageMapper.applyEvents(
      currentMessages: baseMessages,
      events: _orderedEvents(
        filterReplayedSessionDeltas(_state.projectionEvents, incomingEvents),
      ),
    );
    final timeline = _mergeRemoteTimeline(
      incomingTimeline,
      replaceBoundary: replaceTimelineBoundary,
    );
    if (incomingTimeline.items.isNotEmpty) {
      messages = _timelineMessageMapper.mergeTimelineItems(
        messages,
        _timelineUpdatesForProjection(incomingTimeline.items, timeline),
      );
    }
    return _ProjectedBatch(
      messages: List.unmodifiable(_normalizeMessages(messages, timeline)),
      events: projectionEvents,
      timeline: timeline,
    );
  }

  _ProjectedBatch _projectMergedBatch({
    required RemoteSessionModel session,
    required List<GatewayEvent> incomingEvents,
    required AgentTimelinePage incomingTimeline,
    required List<ScheduleDraftModel> pendingScheduleDrafts,
    bool replaceTimelineBoundary = false,
  }) {
    final mergedRawEvents = mergeOlderSessionEventWindow(
      currentEvents: _state.projectionEvents,
      olderEvents: incomingEvents,
    ).events;
    var projectedMessages = _messageMapper.buildMessages(
      session: session,
      events: mergedRawEvents,
      pendingScheduleDrafts: pendingScheduleDrafts,
    );
    final timeline = _mergeRemoteTimeline(
      incomingTimeline,
      replaceBoundary: replaceTimelineBoundary,
    );
    if (timeline.items.isNotEmpty) {
      projectedMessages = _timelineMessageMapper.mergeTimelineItems(
        projectedMessages,
        timeline.items,
      );
    }
    final messages = _normalizeMessages(
      _mergeMessages(_state.messages, projectedMessages),
      timeline,
    );
    final projectionEvents = _measureNormalizedProjectionEvents(
      mergedRawEvents,
    );
    return _ProjectedBatch(
      messages: List.unmodifiable(messages),
      events: projectionEvents,
      timeline: timeline,
    );
  }

  AgentTimelinePage _mergeRemoteTimeline(
    AgentTimelinePage incoming, {
    bool replaceBoundary = false,
  }) {
    // 最近两页逐页更新边界；已主动加载历史时沿用更早游标。
    // Events 的空 Timeline 占位不能覆盖另一条读取链刚提交的游标。
    if (replaceBoundary ||
        (_state.timeline.items.isEmpty && _state.timeline.nextCursor == null)) {
      return AgentTimelineWindow.mergeLatestPage(
        _state.timeline,
        incoming,
        maxItems: maxTimelineItems,
        maxBytes: maxTimelineBytes,
      );
    }
    final merged = AgentTimelineWindow.mergeLivePage(
      _state.timeline,
      incoming,
      maxItems: maxTimelineItems,
      maxBytes: maxTimelineBytes,
    );
    return AgentTimelinePage(
      items: merged.items,
      hasMore: _state.timeline.hasMore,
      nextCursor: _state.timeline.nextCursor,
      snapshotSequence: incoming.snapshotSequence > 0
          ? incoming.snapshotSequence
          : _state.timeline.snapshotSequence,
      latestSequence: merged.latestSequence,
      turnFileCounts: merged.turnFileCounts,
      turnFileChanges: merged.turnFileChanges,
    );
  }

  _ProjectionEvents _normalizeProjectionEvents(List<GatewayEvent> events) {
    final compacted = compactHistoricalSessionEvents(
      _orderedEvents(events.where(isSessionConversationEvent)),
    );
    return _measureNormalizedProjectionEvents(compacted);
  }

  _ProjectionEvents _measureNormalizedProjectionEvents(
    List<GatewayEvent> events,
  ) {
    // Store 不再裁剪历史。已存在 Event 的估算结果缓存在对象上，实时批次只需
    // 线性汇总整数，避免每次都对完整历史重复 JSON 编码。
    final bytes = events.fold<int>(
      0,
      (sum, event) => sum + _estimatedProjectionEventBytes(event),
    );
    return _ProjectionEvents(List.unmodifiable(events), bytes);
  }

  int _estimatedProjectionEventBytes(GatewayEvent event) {
    return _eventByteEstimates[event] ??= _estimatedEventBytes(event);
  }

  List<AgentTimelineItem> _timelineUpdatesForProjection(
    List<AgentTimelineItem> incoming,
    AgentTimelinePage merged,
  ) {
    // 消息必须投影 sequence 校验后的结构，不能绕过窗口保护直接使用迟到快照。
    // 索引只覆盖默认至多 2000 个 Timeline 条目，本批物化量不随完整历史增长。
    final byId = {for (final item in merged.items) item.itemId: item};
    return incoming
        .map((item) => byId[item.itemId] ?? item)
        .toList(growable: false);
  }

  List<ChatMessageModel> _normalizeMessages(
    List<ChatMessageModel> messages,
    AgentTimelinePage timeline,
  ) {
    final unique = _timelineMessageMapper.removeLegacyAssistantDuplicates(
      messages,
      timeline.items,
    );
    return _ensureMessagesOrdered(normalizeGeneratedImageMessages(unique));
  }

  List<ChatMessageModel> _ensureMessagesOrdered(
    List<ChatMessageModel> messages,
  ) {
    for (var index = 1; index < messages.length; index += 1) {
      if (_compareMessages(messages[index - 1], messages[index]) > 0) {
        return [...messages]..sort(_compareMessages);
      }
    }
    return messages;
  }

  List<ChatMessageModel> _mergeMessages(
    List<ChatMessageModel> current,
    List<ChatMessageModel> incoming,
  ) {
    final byId = <String, ChatMessageModel>{
      for (final message in current) message.id: message,
    };
    for (final message in incoming) {
      final previous = byId[message.id];
      final currentRequest = previous?.inputRequest;
      if (currentRequest != null) {
        final nextRequest = message.inputRequest;
        // 旧分页或缺字段 Timeline 不能把问答卡降级为正文、回退为待回答。
        if (nextRequest == null ||
            identical(currentRequest.latest(nextRequest), currentRequest)) {
          continue;
        }
      }
      if (previous != null && previous.isPlan && message.isPlan) {
        byId[message.id] = mergeInlinePlanMessage(previous, message);
        continue;
      }
      byId[message.id] = message;
    }
    return byId.values.toList(growable: false)..sort(_compareMessages);
  }

  _RetainedFiles _mergeFiles({
    required AgentTimelinePage timeline,
    required Map<String, int> incomingCounts,
    required Map<String, SessionTurnFileChangesModel> incomingChanges,
  }) {
    final counts = <String, int>{
      ..._state.turnFileCounts,
      ...timeline.turnFileCounts,
      ...incomingCounts,
    };
    final changes = <String, SessionTurnFileChangesModel>{
      ..._state.turnFileChanges,
      ...timeline.turnFileChanges,
      ...incomingChanges,
    };
    return _RetainedFiles(Map.unmodifiable(counts), Map.unmodifiable(changes));
  }

  AgentTimelinePage _timelineWithFiles(
    AgentTimelinePage page,
    _RetainedFiles files,
  ) {
    return AgentTimelinePage(
      items: page.items,
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
      snapshotSequence: page.snapshotSequence,
      latestSequence: page.latestSequence,
      turnFileCounts: files.counts,
      turnFileChanges: files.changes,
    );
  }

  SessionConversationStoreState _stateWith({
    List<ChatMessageModel>? messages,
    List<GatewayEvent>? projectionEvents,
    int? estimatedProjectionBytes,
    AgentTimelinePage? timeline,
    bool? hasMoreOlderEvents,
    String? nextEventsBefore,
    bool clearNextEventsBefore = false,
    bool? loadingOlder,
    bool? hasLoadedOlder,
    String? olderError,
    bool clearOlderError = false,
    Map<String, int>? turnFileCounts,
    Map<String, SessionTurnFileChangesModel>? turnFileChanges,
    String? latestEventCursor,
    int? revision,
    int? requestGeneration,
  }) {
    return SessionConversationStoreState(
      messages: messages ?? _state.messages,
      projectionEvents: projectionEvents ?? _state.projectionEvents,
      estimatedProjectionBytes:
          estimatedProjectionBytes ?? _state.estimatedProjectionBytes,
      timeline: timeline ?? _state.timeline,
      hasMoreOlderEvents: hasMoreOlderEvents ?? _state.hasMoreOlderEvents,
      nextEventsBefore: clearNextEventsBefore
          ? null
          : nextEventsBefore ?? _state.nextEventsBefore,
      loadingOlder: loadingOlder ?? _state.loadingOlder,
      hasLoadedOlder: hasLoadedOlder ?? _state.hasLoadedOlder,
      olderError: clearOlderError ? null : olderError ?? _state.olderError,
      turnFileCounts: turnFileCounts ?? _state.turnFileCounts,
      turnFileChanges: turnFileChanges ?? _state.turnFileChanges,
      latestEventCursor: latestEventCursor ?? _state.latestEventCursor,
      revision: revision ?? _state.revision,
      requestGeneration: requestGeneration ?? _state.requestGeneration,
    );
  }
}

Map<String, Object?> _scheduleDraftContextValue(ScheduleDraftModel draft) {
  return {
    'id': draft.id,
    'operation': draft.operation,
    'sourceSessionId': draft.sourceSessionId,
    'status': draft.status,
    'createdAt': draft.createdAt,
    'expiresAt': draft.expiresAt,
    'confirmationToken': draft.confirmationToken,
    'scheduleId': draft.scheduleId,
    'runId': draft.runId,
    'expectedVersion': draft.expectedVersion,
    'confirmedAt': draft.confirmedAt,
    'cancelledAt': draft.cancelledAt,
    'input': draft.input?.toJson(),
  };
}

class _ProjectedBatch {
  const _ProjectedBatch({
    required this.messages,
    required this.events,
    required this.timeline,
  });

  final List<ChatMessageModel> messages;
  final _ProjectionEvents events;
  final AgentTimelinePage timeline;
}

class _ProjectionEvents {
  const _ProjectionEvents(this.events, this.bytes);

  final List<GatewayEvent> events;
  final int bytes;
}

class _RetainedFiles {
  const _RetainedFiles(this.counts, this.changes);

  final Map<String, int> counts;
  final Map<String, SessionTurnFileChangesModel> changes;
}

List<GatewayEvent> _orderedEvents(Iterable<GatewayEvent> events) {
  final indexed = events.indexed
      .map(
        (entry) => (
          index: entry.$1,
          event: entry.$2,
          timestamp: DateTime.tryParse(
            entry.$2.timestamp,
          )?.microsecondsSinceEpoch,
        ),
      )
      .toList(growable: false);
  indexed.sort((left, right) {
    final timestamp = (left.timestamp ?? 0x7fffffffffffffff).compareTo(
      right.timestamp ?? 0x7fffffffffffffff,
    );
    return timestamp != 0 ? timestamp : left.index.compareTo(right.index);
  });
  return indexed.map((entry) => entry.event).toList(growable: false);
}

int _compareMessages(ChatMessageModel left, ChatMessageModel right) {
  final leftTime = DateTime.tryParse(left.timestamp)?.microsecondsSinceEpoch;
  final rightTime = DateTime.tryParse(right.timestamp)?.microsecondsSinceEpoch;
  final timestamp = (leftTime ?? 0x7fffffffffffffff).compareTo(
    rightTime ?? 0x7fffffffffffffff,
  );
  if (timestamp != 0) {
    return timestamp;
  }
  if (left.isUser != right.isUser) {
    return left.isUser ? -1 : 1;
  }
  return left.id.compareTo(right.id);
}

String? _advanceLatestCursor(String? current, Iterable<GatewayEvent> incoming) {
  var latest = current;
  var latestTime = DateTime.tryParse(current ?? '');
  for (final event in incoming) {
    if (!isSessionConversationEvent(event)) {
      continue;
    }
    final eventTime = DateTime.tryParse(event.timestamp);
    if (eventTime == null) {
      continue;
    }
    if (latestTime == null || eventTime.isAfter(latestTime)) {
      latest = event.timestamp;
      latestTime = eventTime;
    }
  }
  return latest;
}

String? _advanceLatestCursorCandidate(String? current, String? candidate) {
  final normalizedCandidate = candidate?.trim();
  if (normalizedCandidate == null || normalizedCandidate.isEmpty) {
    return current;
  }
  final candidateTime = DateTime.tryParse(normalizedCandidate);
  if (candidateTime == null) {
    return current;
  }
  final currentTime = DateTime.tryParse(current ?? '');
  if (currentTime == null || candidateTime.isAfter(currentTime)) {
    return normalizedCandidate;
  }
  return current;
}

bool _isCursorStrictlyOlder({required String? current, required String? next}) {
  final normalizedNext = next?.trim();
  if (normalizedNext == null || normalizedNext.isEmpty) {
    return false;
  }
  final normalizedCurrent = current?.trim();
  if (normalizedCurrent == null || normalizedCurrent.isEmpty) {
    return true;
  }
  final currentTime = DateTime.tryParse(normalizedCurrent);
  final nextTime = DateTime.tryParse(normalizedNext);
  if (currentTime != null && nextTime != null) {
    return nextTime.isBefore(currentTime);
  }
  return normalizedNext != normalizedCurrent;
}

int _estimatedEventBytes(GatewayEvent event) {
  try {
    // 身份集合不含正文，但也占内存，计入热缓存预算，避免低估长回答成本。
    return jsonEncode(event.toCacheJson()).length * 2 +
        event.compactedEventIdentities.length * 512;
  } catch (_) {
    return (event.type.length + event.timestamp.length + 64) * 2;
  }
}

int _estimatedMessageBytes(ChatMessageModel message) {
  var total =
      message.id.length +
      message.type.length +
      message.text.length +
      message.timestamp.length +
      (message.tag?.length ?? 0) +
      (message.eventType?.length ?? 0) +
      (message.turnId?.length ?? 0);
  for (final detail in message.details ?? const <ChatMessageDetail>[]) {
    total += detail.title.length + detail.body.length;
  }
  return total * 2;
}

int _estimatedTimelineItemBytes(AgentTimelineItem item) {
  try {
    return jsonEncode({
          'itemId': item.itemId,
          'sessionId': item.sessionId,
          'kind': item.kind,
          'createdAt': item.createdAt,
          'turnId': item.turnId,
          'text': item.text,
          'status': item.status,
          'name': item.name,
          'message': item.message,
          'detail': item.detail,
          'updatedAt': item.updatedAt,
          'firstSequence': item.firstSequence,
          'lastSequence': item.lastSequence,
        }).length *
        2;
  } catch (_) {
    return (item.itemId.length + (item.text?.length ?? 0) + 64) * 2;
  }
}
