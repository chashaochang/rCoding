import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/session_change.dart';
import '../models/session_conversation_turn.dart';
import '../models/session_subagent_snapshot.dart';
import '../models/session_turn_speed.dart';
import 'session_agent_relationship_projection.dart';

class SessionConversationTurnGrouper {
  const SessionConversationTurnGrouper();

  static const _maximumFallbackElapsed = Duration(days: 7);

  List<SessionConversationEntry> group({
    required List<ChatMessageModel> messages,
    required List<GatewayEvent> events,
    String? activeTurnId,
    DateTime? activeTurnStartedAt,
    required String sessionStatus,
    required DateTime now,
    Set<String> hiddenMessageIds = const {},
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
    List<SessionSubagentModel> displayAgents = const [],
  }) {
    // 快照可晚于后台工具到达：只在纯投影中复制精确命中的消息，不污染消息仓库。
    final launches = <String>{
      for (final agent in displayAgents.take(maxDisplayAgentRelationships))
        ?agentRelationshipLaunchKey(agent.parentTurnId, agent.originToolCallId),
    };
    final projectedMessages = launches.isEmpty
        ? messages
        : messages
              .map((message) {
                if (message.isUser ||
                    message.isAssistant ||
                    message.agentLaunch) {
                  return message;
                }
                final key = agentRelationshipLaunchKey(
                  message.turnId,
                  message.callId,
                );
                return key != null && launches.contains(key)
                    ? message.copyWith(agentLaunch: true)
                    : message;
              })
              .toList(growable: false);
    final pendingEntries = _partitionMessages(
      projectedMessages,
      hiddenMessageIds,
    );
    final windows = _buildTurnWindows(events);
    final turnSpeeds = SessionTurnSpeedModel.collectFromEvents(events);
    final entries = <SessionConversationEntry>[];

    for (var index = 0; index < pendingEntries.length; index++) {
      final pending = pendingEntries[index];
      if (pending is _PendingStandaloneEntry) {
        entries.add(SessionConversationMessageEntry(pending.message));
        continue;
      }

      final turn = pending as _PendingTurnEntry;
      final nextTurn = _nextTurn(pendingEntries, index + 1);
      entries.add(
        _buildTurnEntry(
          pending: turn,
          nextTurn: nextTurn,
          windows: windows,
          turnSpeeds: turnSpeeds,
          activeTurnId: activeTurnId,
          activeTurnStartedAt: activeTurnStartedAt,
          sessionStatus: sessionStatus,
          now: now,
          isLastTurn: _nextTurn(pendingEntries, index + 1) == null,
          turnFileCounts: turnFileCounts,
          turnFileChanges: turnFileChanges,
        ),
      );
    }

    return List.unmodifiable(entries);
  }

  List<_PendingEntry> _partitionMessages(
    List<ChatMessageModel> messages,
    Set<String> hiddenMessageIds,
  ) {
    final entries = <_PendingEntry>[];
    _PendingTurnEntry? currentTurn;

    for (final message in messages) {
      if (message.isUser) {
        if (currentTurn != null) {
          entries.add(currentTurn);
        }
        currentTurn = _PendingTurnEntry(
          userMessage: message,
          showUserMessage: !hiddenMessageIds.contains(message.id),
        );
        continue;
      }

      if (currentTurn != null) {
        currentTurn.messages.add(message);
      } else if (!hiddenMessageIds.contains(message.id)) {
        entries.add(_PendingStandaloneEntry(message));
      }
    }

    if (currentTurn != null) {
      entries.add(currentTurn);
    }
    return entries;
  }

  SessionConversationTurnEntry _buildTurnEntry({
    required _PendingTurnEntry pending,
    required _PendingTurnEntry? nextTurn,
    required Map<String, _TurnWindow> windows,
    required Map<String, SessionTurnSpeedModel> turnSpeeds,
    required String? activeTurnId,
    required DateTime? activeTurnStartedAt,
    required String sessionStatus,
    required DateTime now,
    required bool isLastTurn,
    required Map<String, int> turnFileCounts,
    required Map<String, SessionTurnFileChangesModel> turnFileChanges,
  }) {
    final turnId = _resolveTurnId(
      pending: pending,
      nextTurn: nextTurn,
      windows: windows.values,
      activeTurnId: activeTurnId,
      sessionStatus: sessionStatus,
      isLastTurn: isLastTurn,
    );
    final window = turnId == null ? null : windows[turnId];
    // 文件摘要必须与当前轮次精确匹配，不能跨轮回退到相邻回答。
    final turnFileSummary = turnId == null ? null : turnFileChanges[turnId];
    final reportedFileCount = turnId == null ? null : turnFileCounts[turnId];
    final normalizedFileCount = _maxInt(
      reportedFileCount ?? 0,
      turnFileSummary?.totalCount ?? 0,
    );
    final status = _resolveStatus(
      window: window,
      turnId: turnId,
      activeTurnId: activeTurnId,
      sessionStatus: sessionStatus,
      isLastTurn: isLastTurn,
    );
    final isRunning = status == SessionConversationTurnStatus.running;
    final visibleMessages = pending.messages
        .where(_hasVisibleContent)
        .toList(growable: false);
    final actionMessages = <ChatMessageModel>[];
    final stageMessages = <ChatMessageModel>[];
    for (final message in visibleMessages) {
      // 插话是待确认的用户操作，计划卡片和发送反馈不能随执行过程一起收起。
      if (message.isPendingSteering ||
          message.isInputRequest ||
          message.isScheduleDraft ||
          message.isScheduleRunResult ||
          message.isPlan) {
        actionMessages.add(message);
      } else {
        stageMessages.add(message);
      }
    }
    final finalAnswer = _resolveFinalAnswer(stageMessages, isRunning);
    final stages = _buildStages(
      visibleMessages: stageMessages,
      finalAnswer: finalAnswer,
      isRunning: isRunning,
      turnCompletedAt: window?.completedAt,
      now: now,
    );

    final elapsed = _resolveElapsed(
      pending: pending,
      visibleMessages: visibleMessages,
      window: window,
      isRunning: isRunning,
      activeTurnStartedAt: activeTurnStartedAt,
      now: now,
    );
    final turnSpeed =
        !isRunning &&
            finalAnswer != null &&
            finalAnswer.isComplete &&
            turnId != null
        ? turnSpeeds[turnId]
        : null;
    return SessionConversationTurnEntry(
      id: turnId ?? 'turn-${pending.userMessage.id}',
      userMessage: pending.userMessage,
      showUserMessage: pending.showUserMessage,
      stages: stages,
      actionMessages: List.unmodifiable(actionMessages),
      finalAnswer: finalAnswer,
      elapsed: elapsed.value,
      status: status,
      isRunning: isRunning,
      turnFileCount: normalizedFileCount > 0 ? normalizedFileCount : null,
      turnFileChanges: turnFileSummary,
      turnSpeed: turnSpeed,
      runningSince: elapsed.runningSince,
      runningLimit: elapsed.runningLimit,
    );
  }

  List<SessionConversationStage> _buildStages({
    required List<ChatMessageModel> visibleMessages,
    required ChatMessageModel? finalAnswer,
    required bool isRunning,
    required DateTime? turnCompletedAt,
    required DateTime now,
  }) {
    final pendingStages = <_PendingStage>[];
    _PendingStage? currentStage;

    for (final message in visibleMessages) {
      if (identical(message, finalAnswer)) {
        continue;
      }
      // 发起工具独立成段；后续工具与助手回复不能吸附到它的阶段中。
      if (isAgentLaunchMessage(message)) {
        final launchStage = _PendingStage(
          id: message.id,
          firstMessage: message,
        );
        launchStage.processMessages.add(message);
        pendingStages.add(launchStage);
        currentStage = null;
        continue;
      }
      if (message.isAssistant) {
        currentStage = _PendingStage(
          id: message.id,
          firstMessage: message,
          assistantMessage: message,
        );
        pendingStages.add(currentStage);
        continue;
      }

      // 极少数旧事件会先出现命令、再出现助手说明，先建立无说明阶段保留顺序。
      if (currentStage == null) {
        currentStage = _PendingStage(id: message.id, firstMessage: message);
        pendingStages.add(currentStage);
      }
      currentStage.processMessages.add(message);
      currentStage.lastMessage = message;
    }

    // 失败或取消终态只归属到最后一个真正包含操作事件的阶段。
    var summaryStageIndex = -1;
    for (var index = pendingStages.length - 1; index >= 0; index--) {
      if (pendingStages[index].processMessages.any(
        (message) => !isAgentLaunchMessage(message),
      )) {
        summaryStageIndex = index;
        break;
      }
    }

    return List.unmodifiable([
      for (var index = 0; index < pendingStages.length; index++)
        _buildStage(
          stage: pendingStages[index],
          elapsed: _resolveStageElapsed(
            stage: pendingStages[index],
            nextStage: index + 1 < pendingStages.length
                ? pendingStages[index + 1]
                : null,
            finalAnswer: finalAnswer,
            turnCompletedAt: turnCompletedAt,
            isRunning: isRunning && index == pendingStages.length - 1,
            now: now,
          ),
          isCurrent: isRunning && index == pendingStages.length - 1,
          showsTurnSummary: index == summaryStageIndex,
        ),
    ]);
  }

  SessionConversationStage _buildStage({
    required _PendingStage stage,
    required _ResolvedElapsed elapsed,
    required bool isCurrent,
    required bool showsTurnSummary,
  }) {
    return SessionConversationStage(
      id: stage.id,
      assistantMessage: stage.assistantMessage,
      processMessages: List.unmodifiable(stage.processMessages),
      elapsed: elapsed.value,
      isCurrent: isCurrent,
      showsTurnSummary: showsTurnSummary,
      runningSince: elapsed.runningSince,
      runningLimit: elapsed.runningLimit,
    );
  }

  _ResolvedElapsed _resolveStageElapsed({
    required _PendingStage stage,
    required _PendingStage? nextStage,
    required ChatMessageModel? finalAnswer,
    required DateTime? turnCompletedAt,
    required bool isRunning,
    required DateTime now,
  }) {
    final startedAt = _parseTimestamp(stage.firstMessage.timestamp);
    final fixedEnd = nextStage == null
        ? _parseTimestamp(finalAnswer?.timestamp ?? '') ?? turnCompletedAt
        : _parseTimestamp(nextStage.firstMessage.timestamp);
    final ticking = fixedEnd == null && isRunning;
    final endedAt =
        fixedEnd ??
        (ticking ? now.toUtc() : _parseTimestamp(stage.lastMessage.timestamp));
    if (startedAt == null || endedAt == null) {
      return const _ResolvedElapsed(null);
    }

    final elapsed = endedAt.difference(startedAt);
    // 阶段依赖历史消息时间，逆序或异常超长时隐藏比展示错误数字更可靠。
    final value = elapsed.isNegative || elapsed > _maximumFallbackElapsed
        ? null
        : elapsed;
    if (!ticking) {
      return _ResolvedElapsed(value);
    }
    // 逆序时间戳在分组时就判定为不可信，后续计时也保持隐藏。
    if (elapsed.isNegative) {
      return const _ResolvedElapsed(null);
    }
    return _ResolvedElapsed(
      value,
      runningSince: startedAt,
      runningLimit: _maximumFallbackElapsed,
    );
  }

  String? _resolveTurnId({
    required _PendingTurnEntry pending,
    required _PendingTurnEntry? nextTurn,
    required Iterable<_TurnWindow> windows,
    required String? activeTurnId,
    required String sessionStatus,
    required bool isLastTurn,
  }) {
    for (final message in pending.messages.reversed) {
      final messageTurnId = message.turnId?.trim() ?? '';
      if (messageTurnId.isNotEmpty) {
        return messageTurnId;
      }
    }

    final normalizedActiveTurnId = activeTurnId?.trim() ?? '';
    if (isLastTurn &&
        normalizedActiveTurnId.isNotEmpty &&
        _isActiveSessionStatus(sessionStatus)) {
      return normalizedActiveTurnId;
    }

    final userAt = _parseTimestamp(pending.userMessage.timestamp);
    final nextUserAt = nextTurn == null
        ? null
        : _parseTimestamp(nextTurn.userMessage.timestamp);
    if (userAt == null) {
      return null;
    }

    final candidates =
        windows
            .where((window) {
              final startedAt = window.startedAt;
              if (startedAt == null || startedAt.isBefore(userAt)) {
                return false;
              }
              return nextUserAt == null || startedAt.isBefore(nextUserAt);
            })
            .toList(growable: false)
          ..sort((left, right) => left.startedAt!.compareTo(right.startedAt!));
    return candidates.isEmpty ? null : candidates.first.id;
  }

  SessionConversationTurnStatus _resolveStatus({
    required _TurnWindow? window,
    required String? turnId,
    required String? activeTurnId,
    required String sessionStatus,
    required bool isLastTurn,
  }) {
    if (window?.completedAt != null) {
      return _statusFromRaw(window?.status, completedFallback: true);
    }

    final normalizedActiveTurnId = activeTurnId?.trim() ?? '';
    if (isLastTurn &&
        _isActiveSessionStatus(sessionStatus) &&
        (normalizedActiveTurnId.isEmpty || normalizedActiveTurnId == turnId)) {
      return SessionConversationTurnStatus.running;
    }

    if (!isLastTurn) {
      return SessionConversationTurnStatus.completed;
    }

    return _statusFromRaw(sessionStatus, completedFallback: false);
  }

  SessionConversationTurnStatus _statusFromRaw(
    String? value, {
    required bool completedFallback,
  }) {
    switch (value?.trim().toLowerCase()) {
      case 'starting':
      case 'running':
      case 'waiting-approval':
      case 'inprogress':
      case 'in_progress':
        return SessionConversationTurnStatus.running;
      case 'completed':
        return SessionConversationTurnStatus.completed;
      case 'failed':
      case 'error':
        return SessionConversationTurnStatus.failed;
      case 'cancelled':
      case 'canceled':
      case 'interrupted':
        return SessionConversationTurnStatus.cancelled;
      default:
        return completedFallback
            ? SessionConversationTurnStatus.completed
            : SessionConversationTurnStatus.unknown;
    }
  }

  ChatMessageModel? _resolveFinalAnswer(
    List<ChatMessageModel> messages,
    bool isRunning,
  ) {
    var hasNewerStageMessage = false;
    String? trailingDiffTurnId;
    for (final message in messages.reversed) {
      // session-finished 只是当前轮的终态提示，不是下一轮处理过程。
      // 兼容进程内既有消息没有 eventType 的情况，不再隐藏已完成回答及其文件清单。
      if (message.isSystem &&
          (message.eventType == 'session-finished' ||
              message.id.startsWith('finish-'))) {
        continue;
      }
      // 同轮 Diff 可能晚于最终回答抵达，只作为收尾元数据；未知或冲突轮次
      // 仍视为新过程，避免缺少用户锚点的历史窗口把旧回答提升到下一轮。
      if (message.eventType == 'turn/diff/updated') {
        final diffTurnId = message.turnId?.trim();
        if (diffTurnId != null && diffTurnId.isNotEmpty) {
          if (trailingDiffTurnId != null && trailingDiffTurnId != diffTurnId) {
            hasNewerStageMessage = true;
          }
          trailingDiffTurnId ??= diffTurnId;
          continue;
        }
      }
      if (message.isAssistant && message.isFinalAnswer) {
        // 长会话窗口可能暂时缺少中间用户锚点；旧回答后已有新过程消息时，
        // 保留它的原始位置，避免跨轮提升到当前处理过程底部。
        if (hasNewerStageMessage ||
            (trailingDiffTurnId != null &&
                trailingDiffTurnId != message.turnId?.trim())) {
          return null;
        }
        return message;
      }
      hasNewerStageMessage = true;
    }
    if (isRunning) {
      return null;
    }

    final assistants = messages
        // 独立图片属于过程展示，不参与旧协议的阶段检测或最终回答推断。
        .where(
          (message) =>
              message.isAssistant &&
              message.eventType != 'session-generated-image',
        )
        .toList(growable: false);
    if (assistants.any((message) => message.assistantPhase != null)) {
      return null;
    }
    for (final message in assistants.reversed) {
      if (message.isComplete) {
        return message;
      }
    }
    return null;
  }

  _ResolvedElapsed _resolveElapsed({
    required _PendingTurnEntry pending,
    required List<ChatMessageModel> visibleMessages,
    required _TurnWindow? window,
    required bool isRunning,
    required DateTime? activeTurnStartedAt,
    required DateTime now,
  }) {
    final exactDuration = window?.duration;
    if (exactDuration != null) {
      return _ResolvedElapsed(exactDuration);
    }

    var startedAt = window?.startedAt;
    var trustedStart = startedAt != null;
    if (startedAt == null && isRunning && activeTurnStartedAt != null) {
      startedAt = activeTurnStartedAt;
      trustedStart = true;
    }
    startedAt ??= _parseTimestamp(pending.userMessage.timestamp);
    if (startedAt == null) {
      return const _ResolvedElapsed(null);
    }

    DateTime? endedAt = window?.completedAt;
    final ticking = endedAt == null && isRunning;
    if (ticking) {
      endedAt = now;
    }
    if (endedAt == null) {
      for (final message in visibleMessages.reversed) {
        endedAt = _parseTimestamp(message.timestamp);
        if (endedAt != null) {
          break;
        }
      }
    }
    if (endedAt == null) {
      return const _ResolvedElapsed(null);
    }

    final elapsed = endedAt.difference(startedAt);
    // 截断事件窗口可能只剩会话首轮提示和当前过程消息；这种时间跨度不可信，
    // 隐藏耗时比展示固定的“168 小时”更准确。
    final limit = trustedStart ? null : _maximumFallbackElapsed;
    final Duration? value = elapsed.isNegative
        ? Duration.zero
        : (limit != null && elapsed > limit ? null : elapsed);
    return ticking
        ? _ResolvedElapsed(value, runningSince: startedAt, runningLimit: limit)
        : _ResolvedElapsed(value);
  }

  Map<String, _TurnWindow> _buildTurnWindows(List<GatewayEvent> events) {
    final windows = <String, _TurnWindow>{};
    final explicitCompleted = <String>{};
    String? recentTurnId;
    DateTime? recentStartedAt;
    for (final event in events) {
      final payload = event.payload ?? const <String, dynamic>{};
      if (event.type == 'session-user-input') {
        recentTurnId = null;
        recentStartedAt = _parseTimestamp(event.timestamp);
      }
      if (event.type == 'session-finished') {
        final session = payload['session'];
        final id =
            (payload['turnId'] ??
                    (session is Map
                        ? session['activeTurnId'] ??
                              session['lastCompletedTurnId']
                        : null) ??
                    recentTurnId)
                ?.toString() ??
            'legacy-finished-${event.timestamp}';
        // 旧 Pi 只有 session-finished；用该轮输出 ID 关联，规范事件优先。
        if (!explicitCompleted.contains(id)) {
          final current =
              windows[id] ?? _TurnWindow(id: id, startedAt: recentStartedAt);
          windows[id] = current.copyWith(
            completedAt: _parseTimestamp(event.timestamp),
            status:
                (payload['status'] ??
                        (session is Map ? session['status'] : null))
                    ?.toString(),
          );
        }
        recentTurnId = null;
        recentStartedAt = null;
      }
      if (event.type != 'session-output') {
        continue;
      }
      final eventType = payload['eventType']?.toString() ?? '';
      final jsonPayload =
          (payload['jsonPayload'] as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{};
      final turn =
          (jsonPayload['turn'] as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{};
      final id = (turn['id'] ?? jsonPayload['turnId'])?.toString().trim() ?? '';
      if (id.isEmpty) {
        continue;
      }
      recentTurnId = id;
      recentStartedAt ??= _parseTimestamp(event.timestamp);
      if (eventType != 'turn/started' && eventType != 'turn/completed') {
        continue;
      }
      final current = windows[id] ?? _TurnWindow(id: id);
      if (eventType == 'turn/started' && current.completedAt != null) continue;
      if (eventType == 'turn/completed') explicitCompleted.add(id);
      final timestamp = _parseTimestamp(event.timestamp);
      windows[id] = current.copyWith(
        startedAt: eventType == 'turn/started' ? timestamp : null,
        completedAt: eventType == 'turn/completed' ? timestamp : null,
        duration: eventType == 'turn/completed'
            ? _parseDuration(turn['durationMs'])
            : null,
        status: turn['status']?.toString(),
      );
    }
    return windows;
  }

  _PendingTurnEntry? _nextTurn(List<_PendingEntry> entries, int startIndex) {
    for (var index = startIndex; index < entries.length; index++) {
      final entry = entries[index];
      if (entry is _PendingTurnEntry) {
        return entry;
      }
    }
    return null;
  }

  bool _hasVisibleContent(ChatMessageModel message) {
    if (!message.isAssistant) {
      return true;
    }
    return message.text.trim().isNotEmpty ||
        message.attachments.isNotEmpty ||
        message.generatedImages.isNotEmpty ||
        message.workspaceFileRefs.isNotEmpty ||
        message.contentBlocks.isNotEmpty ||
        message.memoryCitation != null ||
        (message.details?.isNotEmpty ?? false);
  }

  bool _isActiveSessionStatus(String status) {
    return status == 'starting' ||
        status == 'running' ||
        status == 'waiting-approval';
  }

  DateTime? _parseTimestamp(String value) {
    final parsed = DateTime.tryParse(value.trim());
    return parsed?.toUtc();
  }

  Duration? _parseDuration(Object? value) {
    final milliseconds = value is num
        ? value
        : num.tryParse(value?.toString().trim() ?? '');
    if (milliseconds == null || !milliseconds.isFinite || milliseconds < 0) {
      return null;
    }
    return Duration(microseconds: (milliseconds * 1000).round());
  }

  int _maxInt(int left, int right) => left > right ? left : right;
}

sealed class _PendingEntry {}

final class _PendingStandaloneEntry extends _PendingEntry {
  _PendingStandaloneEntry(this.message);

  final ChatMessageModel message;
}

final class _PendingTurnEntry extends _PendingEntry {
  _PendingTurnEntry({required this.userMessage, required this.showUserMessage});

  final ChatMessageModel userMessage;
  final bool showUserMessage;
  final List<ChatMessageModel> messages = [];
}

final class _PendingStage {
  _PendingStage({
    required this.id,
    required this.firstMessage,
    this.assistantMessage,
  }) : lastMessage = firstMessage;

  final String id;
  final ChatMessageModel firstMessage;
  ChatMessageModel lastMessage;
  final ChatMessageModel? assistantMessage;
  final List<ChatMessageModel> processMessages = [];
}

class _TurnWindow {
  const _TurnWindow({
    required this.id,
    this.startedAt,
    this.completedAt,
    this.duration,
    this.status,
  });

  final String id;
  final DateTime? startedAt;
  final DateTime? completedAt;
  final Duration? duration;
  final String? status;

  _TurnWindow copyWith({
    DateTime? startedAt,
    DateTime? completedAt,
    Duration? duration,
    String? status,
  }) {
    return _TurnWindow(
      id: id,
      startedAt: startedAt ?? this.startedAt,
      completedAt: completedAt ?? this.completedAt,
      duration: duration ?? this.duration,
      status: status ?? this.status,
    );
  }
}

/// 分组时的耗时快照；运行中项额外携带计时起点，供展示层按时钟实时计算。
final class _ResolvedElapsed {
  const _ResolvedElapsed(this.value, {this.runningSince, this.runningLimit});

  final Duration? value;
  final DateTime? runningSince;
  final Duration? runningLimit;
}
