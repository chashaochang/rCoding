import 'dart:convert';

import '../l10n/app_text.dart';
import '../models/assistant_content_block.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/generated_chat_image.dart';
import '../models/input_request.dart';
import '../models/memory_citation.dart';
import '../models/remote_session.dart';
import '../models/schedule_draft.dart';
import '../models/schedule_run_result.dart';
import '../models/session_attachment.dart';
import '../models/session_plan_snapshot.dart';
import '../models/workspace_file_reference.dart';
import 'session_generated_image_projection.dart';
import 'session_pi_events.dart';
import 'session_antigravity_events.dart';
import 'session_context_compaction.dart';
import 'session_claude_tool_detail.dart';
import 'session_file_change_summary.dart';
import 'session_plan_message.dart';
import 'session_tool_type.dart';

String _extractReasoningItemText(Map<String, dynamic> item) {
  final parts = <String>[];
  void collect(Object? value) {
    if (value is String) {
      final trimmed = value.trim();
      if (trimmed.isNotEmpty) {
        parts.add(trimmed);
      }
      return;
    }
    if (value is List) {
      for (final entry in value.take(32)) {
        if (entry is String) {
          final trimmed = entry.trim();
          if (trimmed.isNotEmpty) {
            parts.add(trimmed);
          }
        } else if (entry is Map && entry['text'] is String) {
          final trimmed = (entry['text'] as String).trim();
          if (trimmed.isNotEmpty) {
            parts.add(trimmed);
          }
        }
      }
    }
  }

  collect(item['text']);
  if (parts.isEmpty) {
    collect(item['summary']);
  }
  if (parts.isEmpty) {
    collect(item['content']);
  }
  return parts.join('\n\n');
}

String _normalizeCommandText(String command) {
  final trimmed = command.trim();
  if (trimmed.startsWith('/bin/bash -lc ')) {
    final body = trimmed.substring('/bin/bash -lc '.length).trim();
    if ((body.startsWith("'") && body.endsWith("'")) ||
        (body.startsWith('"') && body.endsWith('"'))) {
      return body.substring(1, body.length - 1);
    }
    return body;
  }

  return trimmed;
}

String _truncateInline(String value, {int maxLength = 56}) {
  final normalized = value.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return '${normalized.substring(0, maxLength - 3)}...';
}

String _classifyCommandTag(String command) {
  final normalized = _normalizeCommandText(command).toLowerCase();
  if (normalized.startsWith('git ')) {
    return 'Git';
  }
  if (normalized.startsWith('curl ')) {
    return 'Curl';
  }
  return AppText.current('命令');
}

String _summarizeCommand(String command) {
  return _truncateInline(_normalizeCommandText(command));
}

String _summarizeFileChanges(List<Map<String, dynamic>> changes) {
  return _truncateInline(
    summarizeChangedFilePaths(
      changes.map((change) => change['path']),
      fallback: AppText.current('暂无变更明细'),
    ),
    maxLength: 64,
  );
}

String _prettyJson(Object? value) {
  if (value == null) {
    return 'null';
  }

  const encoder = JsonEncoder.withIndent('  ');
  try {
    return encoder.convert(value);
  } catch (_) {
    return value.toString();
  }
}

String _readStructuredEventText(Object? value) {
  if (value == null) {
    return '';
  }

  if (value is String) {
    return value.trim();
  }

  if (value is Map) {
    final map = value.cast<dynamic, dynamic>();
    for (final key in const [
      'message',
      'error',
      'text',
      'detail',
      'details',
      'reason',
      'summary',
      'description',
      'status',
    ]) {
      final text = _readStructuredEventText(map[key]);
      if (text.isNotEmpty) {
        return text;
      }
    }

    final itemText = _readStructuredEventText(map['item']);
    if (itemText.isNotEmpty) {
      return itemText;
    }
  }

  if (value is Iterable) {
    for (final item in value) {
      final text = _readStructuredEventText(item);
      if (text.isNotEmpty) {
        return text;
      }
    }
  }

  return '';
}

List<GeneratedChatImageModel> _mergeGeneratedImages(
  List<GeneratedChatImageModel> current,
  List<GeneratedChatImageModel> incoming,
) {
  final byIdentity = <String, GeneratedChatImageModel>{};
  for (final image in [...current, ...incoming]) {
    if (image.identityKey.isNotEmpty) {
      byIdentity[image.identityKey] = image;
    }
  }
  return List.unmodifiable(byIdentity.values);
}

const _legacyTruncatedAgentMessageLength = 4001;

String _completedAssistantText(String existingText, String completedText, [bool truncated = false]) {
  if (truncated && existingText.length > completedText.length && existingText.startsWith(completedText)) return existingText;
  final legacyPrefix = completedText.endsWith('…')
      ? completedText.substring(0, completedText.length - 1)
      : '';
  // 仅兼容旧 Gateway 固定的 4000 字符截断，正常终态仍应覆盖流式草稿。
  if (existingText.length > completedText.length &&
      completedText.length == _legacyTruncatedAgentMessageLength &&
      legacyPrefix.length == _legacyTruncatedAgentMessageLength - 1 &&
      existingText.startsWith(legacyPrefix)) {
    return existingText;
  }
  return completedText;
}

String _summarizeWarningOrErrorEvent({
  required String eventType,
  required String chunk,
  required Map<String, dynamic> jsonPayload,
  required Map<String, dynamic> payload,
}) {
  final trimmedChunk = chunk.trim();
  if (trimmedChunk.isNotEmpty) {
    try {
      final parsed = jsonDecode(trimmedChunk);
      final parsedChunkText = _readStructuredEventText(parsed);
      if (parsedChunkText.isNotEmpty) {
        return parsedChunkText;
      }
    } catch (_) {
      // chunk 可能只是普通 stderr 文本，不是 JSON；直接使用原文即可。
    }
    return trimmedChunk;
  }

  final jsonText = _readStructuredEventText(jsonPayload);
  if (jsonText.isNotEmpty) {
    return jsonText;
  }

  final payloadText = _readStructuredEventText(payload);
  if (payloadText.isNotEmpty) {
    return payloadText;
  }

  return eventType.isNotEmpty ? eventType : AppText.current('系统异常事件');
}

List<ChatMessageDetail> _buildEventDetails(
  GatewayEvent event, {
  Map<String, dynamic>? jsonPayload,
  List<ChatMessageDetail> leading = const [],
}) {
  final payload = event.payload ?? const <String, dynamic>{};
  final effectivePayload = jsonPayload ?? payload;
  final eventType = payload['eventType']?.toString() ?? '';
  final hideRawStructure =
      eventType == 'item/agentMessage/delta' ||
      eventType == 'item/commandExecution/outputDelta';
  final details = <ChatMessageDetail>[
    ...leading,
    ChatMessageDetail(title: AppText.current('时间'), body: event.timestamp),
    if ((event.sessionId ?? '').isNotEmpty)
      ChatMessageDetail(
        title: AppText.current('会话 ID'),
        body: event.sessionId!,
      ),
    if ((payload['eventType']?.toString() ?? '').isNotEmpty &&
        !hideRawStructure)
      ChatMessageDetail(
        title: AppText.current('底层事件类型'),
        body: payload['eventType']!.toString(),
      ),
    if (!hideRawStructure)
      ChatMessageDetail(
        title: AppText.current('原始事件'),
        body: _prettyJson(effectivePayload),
      ),
  ];
  return details;
}

class SessionEventMessageMapper {
  const SessionEventMessageMapper();

  List<ChatMessageModel> buildMessages({
    required RemoteSessionModel session,
    required List<GatewayEvent> events,
    List<ScheduleDraftModel> pendingScheduleDrafts = const [],
  }) {
    final messageMap = <String, ChatMessageModel>{};
    final orderedMessages = <ChatMessageModel>[
      ChatMessageModel(
        id: 'prompt-${session.id}',
        type: 'user',
        text: session.prompt,
        timestamp: session.createdAt,
        isComplete: true,
      ),
    ];

    for (final event in events) {
      _consumeEvent(
        event: event,
        messageMap: messageMap,
        orderedMessages: orderedMessages,
      );
    }

    final resolvedDraftIds = events
        .where((event) => event.type == 'schedule-draft-updated')
        .where(
          (event) =>
              (event.payload?['status']?.toString().trim() ?? '') != 'pending',
        )
        .map((event) => event.payload?['draftId']?.toString().trim() ?? '')
        .where((draftId) => draftId.isNotEmpty)
        .toSet();
    for (final draft in pendingScheduleDrafts.take(20)) {
      if (!draft.isPending ||
          draft.id.isEmpty ||
          draft.sourceSessionId.isEmpty ||
          resolvedDraftIds.contains(draft.id)) {
        continue;
      }
      final existing = messageMap['schedule-draft-${draft.id}']?.scheduleDraft;
      if (existing != null &&
          existing.configurationRevision > draft.configurationRevision) {
        continue;
      }
      _upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: _buildScheduleDraftMessage(draft, timestamp: draft.createdAt),
      );
    }

    return normalizeGeneratedImageMessages(orderedMessages);
  }

  List<ChatMessageModel> applyEvent({
    required List<ChatMessageModel> currentMessages,
    required GatewayEvent event,
  }) {
    return applyEvents(currentMessages: currentMessages, events: [event]);
  }

  /// 同一帧的实时事件共用一次消息索引，避免每个 delta 都重新扫描整份消息列表。
  List<ChatMessageModel> applyEvents({
    required List<ChatMessageModel> currentMessages,
    required Iterable<GatewayEvent> events,
  }) {
    final messageMap = {
      for (final message in currentMessages) message.id: message,
    };
    final nextMessages = [...currentMessages];

    for (final event in events) {
      _consumeEvent(
        event: event,
        messageMap: messageMap,
        orderedMessages: nextMessages,
      );
    }

    return normalizeGeneratedImageMessages(nextMessages);
  }

  void _consumeEvent({
    required GatewayEvent event,
    required Map<String, ChatMessageModel> messageMap,
    required List<ChatMessageModel> orderedMessages,
  }) {
    if (event.type != 'session-output') {
      if (event.type == 'schedule-run-result') {
        final result = ScheduleRunResultModel.fromPayload(
          event.payload ?? const <String, dynamic>{},
        );
        if (result.scheduleId.isEmpty ||
            result.scheduleRunId.isEmpty ||
            result.status.isEmpty) {
          return;
        }
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: 'schedule-run-result-${result.scheduleRunId}',
            type: 'schedule-run-result',
            text: result.resultSummary.isNotEmpty
                ? result.resultSummary
                : result.content,
            timestamp: event.timestamp,
            isComplete: true,
            eventType: event.type,
            scheduleRunResult: result,
          ),
        );
        return;
      }

      if (event.type == 'session-memory-citation') {
        final citation = MemoryCitationModel.fromPayload(
          event.payload ?? const <String, dynamic>{},
        );
        if (citation.entries.isEmpty) {
          return;
        }

        ChatMessageModel? existing;
        final itemId = citation.itemId?.trim() ?? '';
        if (itemId.isNotEmpty) {
          existing = messageMap[itemId];
        }
        if (existing == null && (citation.turnId?.trim().isNotEmpty ?? false)) {
          for (final message in orderedMessages.reversed) {
            if (message.isAssistant && message.turnId == citation.turnId) {
              existing = message;
              break;
            }
          }
        }

        final messageId = itemId.isNotEmpty
            ? itemId
            : 'memory-citation-${citation.turnId ?? event.timestamp}';
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message:
              (existing ??
                      ChatMessageModel(
                        id: messageId,
                        type: 'assistant',
                        text: '',
                        timestamp: event.timestamp,
                        isComplete: true,
                        eventType: event.type,
                        turnId: citation.turnId,
                      ))
                  .copyWith(memoryCitation: citation),
        );
        return;
      }

      if (event.type == 'session-generated-image') {
        final payload = event.payload ?? const <String, dynamic>{};
        final image = GeneratedChatImageModel.fromPayload(payload);
        if (image.identityKey.isEmpty) {
          return;
        }

        final turnId = image.turnId?.trim() ?? '';
        // 按轮次和内容身份独立定位；HTTP/WS 重放不能迁移到后来的助手回答。
        final messageId = 'generated-image-$turnId-${image.identityKey}';
        final existing = messageMap[messageId];
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message:
              (existing ??
                      ChatMessageModel(
                        id: messageId,
                        type: 'assistant',
                        text: '',
                        timestamp: event.timestamp,
                        // 图片事件已经携带完整图片数据和元信息，到达 App 时生成流程已结束。
                        isComplete: true,
                        eventType: event.type,
                        turnId: turnId.isEmpty ? null : turnId,
                        assistantPhase: 'commentary',
                      ))
                  .copyWith(
                    isComplete: true,
                    generatedImages: _mergeGeneratedImages(
                      existing?.generatedImages ?? const [],
                      [image],
                    ),
                  ),
        );
        return;
      }

      if (event.type == 'session-user-input') {
        final prompt = event.payload?['prompt']?.toString() ?? '';
        final attachments = _parseAttachments(event.payload?['attachments']);
        final workspaceFileRefs = _parseWorkspaceFileRefs(
          event.payload?['workspaceFileRefs'],
        );
        if (prompt.isEmpty) {
          return;
        }

        // 同文插话可能是用户真实发送的另一条消息；只按事件身份更新，
        // 不能把“继续”等相邻同文本请求当成重复。乐观占位由 Store 原子替换。
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: event.payload?['clientUserMessageId']?.toString() ??
                'user-${event.sessionId}-${event.timestamp}',
            type: 'user',
            text: prompt,
            timestamp: event.timestamp,
            isComplete: true,
            attachments: attachments,
            workspaceFileRefs: workspaceFileRefs,
          ),
        );
        return;
      }

      if (event.type == 'session-finished') {
        final sessionJson = (event.payload?['session'] as Map?)
            ?.cast<String, dynamic>();
        final sessionStatus = (event.payload?['status'] ?? sessionJson?['status'])?.toString() ?? '';
        _interruptPendingEvents(messageMap, orderedMessages, status: sessionStatus);
        final finishText = switch (sessionStatus) {
          'completed' => AppText.current('本次会话已完成'),
          'failed' => AppText.current('本次会话执行失败'),
          'cancelled' => AppText.current('本次会话已取消'),
          _ => AppText.current('本次会话已结束'),
        };
        if (_shouldSkipDuplicatedFinishMessage(
          orderedMessages: orderedMessages,
          text: finishText,
        )) {
          return;
        }

        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: 'finish-${event.sessionId}-${event.timestamp}',
            type: 'system',
            text: finishText,
            timestamp: event.timestamp,
            isComplete: true,
            eventType: 'session-finished',
            eventStatus: sessionStatus.isEmpty ? null : sessionStatus,
          ),
        );
        return;
      }

      if (event.type == 'approval-requested') {
        // 授权事件本身已经被 gateway 写入历史，这里补成系统消息后，
        // 用户重进会话也能在聊天流水里看到“何时申请过授权”。
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: _buildApprovalRequestedMessage(event),
        );
        return;
      }

      if (event.type == 'approval-resolved') {
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: _buildApprovalResolvedMessage(event),
        );
        return;
      }

      if (event.type == 'input-requested' || event.type == 'input-resolved') {
        final raw = event.payload?['request'];
        if (raw is Map) {
          _upsertInputRequest(
            raw.cast<String, dynamic>(),
            event,
            messageMap,
            orderedMessages,
          );
        }
        return;
      }

      if (event.type == 'schedule-draft') {
        final draftJson = (event.payload?['draft'] as Map?)
            ?.cast<String, dynamic>();
        if (draftJson == null) {
          return;
        }
        final draft = ScheduleDraftModel.fromJson(draftJson);
        if (draft.id.isEmpty || draft.sourceSessionId.isEmpty) {
          return;
        }
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: _buildScheduleDraftMessage(
            draft,
            timestamp: event.timestamp,
            eventType: event.type,
          ),
        );
        return;
      }

      if (event.type == 'schedule-draft-updated') {
        final payload = event.payload ?? const <String, dynamic>{};
        final draftId = payload['draftId']?.toString().trim() ?? '';
        final messageId = 'schedule-draft-$draftId';
        final existing = messageMap[messageId];
        final draft = existing?.scheduleDraft;
        if (draft == null) {
          final updated = (payload['draft'] as Map?)?.cast<String, dynamic>();
          if (updated != null && payload['status'] == 'pending') {
            final next = ScheduleDraftModel.fromJson(updated);
            if (next.id == draftId && next.isPending) {
              _upsertMessage(
                messageMap: messageMap,
                orderedMessages: orderedMessages,
                message: _buildScheduleDraftMessage(
                  next,
                  timestamp: event.timestamp,
                ),
              );
            }
          }
          return;
        }
        _replaceMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: existing!.copyWith(
            scheduleDraft: draft.applyUpdate(payload),
          ),
        );
        return;
      }

      if (event.type == 'session-plan-updated') {
        final snapshot = SessionPlanSnapshotModel.fromEvent(event);
        if (snapshot == null || snapshot.isEmpty) {
          return;
        }
        final planMessage = buildInlinePlanMessage(
          snapshot,
          eventType: event.type,
        );
        final existing = messageMap[planMessage.id];
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: existing == null
              ? planMessage
              : mergeInlinePlanMessage(existing, planMessage),
        );
      }
      return;
    }

    final payload = event.payload ?? const {};
    final eventType = payload['eventType']?.toString();
    final chunk = payload['chunk']?.toString() ?? '';
    final jsonPayload =
        (payload['jsonPayload'] as Map?)?.cast<String, dynamic>() ?? const {};

    final acpMessage = antigravityEventMessage(event, payload);
    if (acpMessage != null) {
      final previous = messageMap[acpMessage.id];
      if (previous?.isComplete == true && !acpMessage.isComplete) return;
      _replaceMessage(messageMap: messageMap, orderedMessages: orderedMessages,
        message: acpMessage.copyWith(timestamp: previous?.timestamp ?? event.timestamp));
      return;
    }

    // 汇总投影仅供文件变更与统计消费，正文仍使用原始 Timeline。
    if (eventType == 'claude-code/toolSnapshot') return;
    final claudeTool = claudeToolDetailMessage(event, payload);
    if (claudeTool != null) {
      final existing = messageMap[claudeTool.id];
      if (existing?.isComplete == true && !claudeTool.isComplete) return;
      _replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: claudeTool,
      );
      return;
    }

    if (eventType == 'turn/completed') {
      final turn = jsonPayload['turn'];
      final turnId =
          jsonPayload['turnId']?.toString() ??
          (turn is Map ? turn['id']?.toString() : null);
      if (turnId?.isNotEmpty == true) {
        _interruptPendingEvents(messageMap, orderedMessages, turnId: turnId,
          status: turn is Map ? turn['status']?.toString() ?? '' : '');
      }
    }
    final contextItem = jsonPayload['item'];
    // 子任务启动调用的开始和回执共用一行；后续互动不能变成新的派发位置。
    if ((eventType == 'item/started' || eventType == 'item/completed') &&
        contextItem is Map && contextItem['type'] == 'subAgentActivity' &&
        contextItem['kind'] == 'started' && contextItem['agentThreadId'] is String) {
      final call = contextItem['id'];
      final turn = jsonPayload['turnId'];
      if (call is String && call.isNotEmpty && turn is String && turn.isNotEmpty) {
        final previous = messageMap[call];
        if (previous?.isComplete == true) return;
        _upsertMessage(messageMap: messageMap, orderedMessages: orderedMessages,
          message: ChatMessageModel(id: call, callId: call, turnId: turn, agentLaunch: true,
            type: 'command', toolType: 'subagent', text: AppText.current('Agent 任务'),
            timestamp: previous?.timestamp ?? event.timestamp, eventType: eventType,
            isComplete: eventType == 'item/completed'));
      }
      return;
    }
    if ((eventType == 'item/started' || eventType == 'item/completed') &&
        contextItem is Map &&
        contextItem['type'] == 'contextCompaction') {
      final itemId = contextItem['id']?.toString().trim() ?? '';
      if (itemId.isEmpty) return;
      final existing = messageMap[itemId];
      // 完成事件可能先由历史页返回，迟到的开始事件不能将其改回运行中。
      if (existing?.isComplete == true && eventType == 'item/started') return;
      final rawStatus = contextItem['status'];
      final status = rawStatus == 'failed' || rawStatus == 'cancelled'
          ? rawStatus.toString()
          : eventType == 'item/started'
          ? 'running'
          : 'completed';
      _upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: contextCompactionMessage(
          id: itemId,
          timestamp: existing?.timestamp ?? event.timestamp,
          turnId: jsonPayload['turnId']?.toString(),
          status: status,
          trigger: contextItem['trigger']?.toString(),
          summary: contextItem['summary']?.toString(),
          summaryContentRef: contextItem['summaryContent'] is Map ? (contextItem['summaryContent'] as Map)['contentRef'] as String? : null,
          summaryTruncated: contextItem['summaryTruncated'] == true,
          tokensBefore: contextItem['tokensBefore'] is int ? contextItem['tokensBefore'] as int : null,
          error: contextItem['error']?.toString(),
        ),
      );
      return;
    }

    if (eventType == 'provider/contextInjected') {
      final label = jsonPayload['label']?.toString().trim() ?? '';
      if (label.isEmpty) {
        return;
      }
      final contextType = jsonPayload['contextType']?.toString().trim() ?? '';
      final path = jsonPayload['path']?.toString().trim() ?? '';
      _upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: jsonPayload['itemId']?.toString().trim().isNotEmpty == true
              ? jsonPayload['itemId']!.toString()
              : 'context-${event.timestamp}',
          type: 'system',
          tag: AppText.current('上下文注入'),
          text: label,
          timestamp: event.timestamp,
          isComplete: true,
          eventType: eventType,
          turnId: jsonPayload['turnId']?.toString(),
          details: [
            if (contextType.isNotEmpty)
              ChatMessageDetail(
                title: AppText.current('来源类型'),
                body: contextType,
              ),
            if (path.isNotEmpty)
              ChatMessageDetail(title: AppText.current('路径'), body: path),
          ],
        ),
      );
      return;
    }

    if (eventType == 'item/started') {
      if (jsonPayload['sourceProvider']?.toString() == 'deepseek-harness') {
        final itemId = jsonPayload['itemId']?.toString().trim() ?? '';
        if (itemId.isEmpty) {
          return;
        }
        final toolName = jsonPayload['toolName']?.toString().trim() ?? '';
        final summary = jsonPayload['summary']?.toString().trim() ?? '';
        final command = jsonPayload['command']?.toString().trim() ?? '';
        final path = jsonPayload['path']?.toString().trim() ?? '';
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: itemId,
            type: 'command',
            tag: toolName.isEmpty ? AppText.current('工具') : toolName,
            toolType: normalizeSessionToolType(toolName),
            eventStatus: jsonPayload['status']?.toString() ?? 'inProgress',
            eventLevel: jsonPayload['level'] is String ? jsonPayload['level'] as String : null,
            command: jsonPayload['command'] is String ? jsonPayload['command'] as String : null,
            exitCode: jsonPayload['exitCode'] is int ? jsonPayload['exitCode'] as int : null,
            text: summary.isNotEmpty
                ? summary
                : toolName.isNotEmpty
                ? AppText.current('执行工具')
                : AppText.current('工具执行'),
            timestamp: event.timestamp,
            isComplete: false,
            eventType: eventType,
            turnId: jsonPayload['turnId']?.toString(),
            details: [
              if (command.isNotEmpty)
                ChatMessageDetail(title: AppText.current('命令'), body: command),
              if (path.isNotEmpty)
                ChatMessageDetail(title: AppText.current('路径'), body: path),
            ],
          ),
        );
        return;
      }
      final item =
          (jsonPayload['item'] as Map?)?.cast<String, dynamic>() ?? const {};
      final itemId = item['id']?.toString() ?? '';
      if ((item['type'] == 'commandExecution' || item['type'] == 'fileChange') &&
          itemId.isNotEmpty) {
        final existing = messageMap[itemId];
        if (existing?.isComplete == true) return;
        final isCommand = item['type'] == 'commandExecution';
        final command = item['command'] is String ? item['command'] as String : null;
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: itemId,
            type: 'command',
            text: isCommand
                ? command == null ? AppText.current('命令执行中') : _summarizeCommand(command)
                : AppText.current('文件变更'),
            tag: isCommand ? _classifyCommandTag(command ?? '') : AppText.current('代码变更'),
            timestamp: existing?.timestamp ?? event.timestamp,
            isComplete: false,
            eventType: eventType,
            turnId: jsonPayload['turnId']?.toString(),
            toolType: isCommand ? 'shell' : 'file-change',
            eventStatus: item['status']?.toString() ?? 'inProgress',
            eventLevel: item['level'] is String ? item['level'] as String : null,
            command: command,
            exitCode: item['exitCode'] is int ? item['exitCode'] as int : null,
            details: existing?.details,
          ),
        );
        return;
      }
      if (item['type']?.toString() == 'agentMessage' && itemId.isNotEmpty) {
        final existing = messageMap[itemId];
        final rawRequest = item['inputRequest'];
        if (rawRequest is Map) {
          _upsertInputRequest(
            rawRequest.cast<String, dynamic>(),
            event,
            messageMap,
            orderedMessages,
          );
          return;
        }
        if (existing?.isInputRequest == true) return;
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message:
              (existing ??
                      ChatMessageModel(
                        id: itemId,
                        type: 'assistant',
                        text: item['text']?.toString() ?? '',
                        timestamp: event.timestamp,
                        isComplete: false,
                        eventType: eventType,
                        turnId: jsonPayload['turnId']?.toString(),
                      ))
                  .copyWith(
                    isComplete: false,
                    turnId: jsonPayload['turnId']?.toString(),
                    assistantPhase: item['phase']?.toString(),
                  ),
        );
      }
      return;
    }

    if (eventType == 'item/agentMessage/delta') {
      final itemId = jsonPayload['itemId']?.toString();
      if (itemId == null || itemId.isEmpty) {
        return;
      }
      final deltaText = jsonPayload['delta']?.toString() ?? chunk;
      final turnId = jsonPayload['turnId']?.toString();
      final existing = messageMap[itemId];
      // 已完成答案是权威全文，迟到的增量不能再次污染正文。
      if (existing?.isInputRequest == true || existing?.isComplete == true) return;
      if (existing != null) {
        _replaceMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: existing.copyWith(
            id: itemId,
            text: '${existing.text}$deltaText',
            turnId: turnId,
          ),
        );
        return;
      }

      _upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: itemId,
          type: 'assistant',
          text: deltaText,
          timestamp: event.timestamp,
          isComplete: false,
          eventType: eventType,
          turnId: turnId,
        ),
      );
      return;
    }

    final piMessage = piEventMessage(eventType ?? '', jsonPayload, event.timestamp);
    if (piMessage != null) {
      _replaceMessage(messageMap: messageMap, orderedMessages: orderedMessages, message: piMessage);
      return;
    }

    if (eventType == 'turn/plan/updated') {
      final snapshot = SessionPlanSnapshotModel.fromEvent(event);
      if (snapshot == null || snapshot.isEmpty) {
        return;
      }
      final planMessage = buildInlinePlanMessage(
        snapshot,
        eventType: 'turn/plan/updated',
        turnId: jsonPayload['turnId']?.toString(),
      );
      final existing = messageMap[planMessage.id];
      _upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: existing == null
            ? planMessage
            : mergeInlinePlanMessage(existing, planMessage),
      );
      return;
    }

    if (eventType == 'item/reasoning/textDelta' ||
        eventType == 'item/reasoning/summaryTextDelta' ||
        eventType == 'item/reasoning/completed') {
      final id = 'reasoning-${jsonPayload['itemId']}';
      final existing = messageMap[id];
      final ended = eventType == 'item/reasoning/completed';
      if (!ended && existing?.isComplete == true) return;
      final oldBody = existing?.details?.firstOrNull?.body ?? existing?.text ?? '';
      final delta = chunk.isNotEmpty
          ? chunk
          : (jsonPayload['delta']?.toString() ?? '');
      final body = ended
          ? jsonPayload['text']?.toString() ?? oldBody
          : '$oldBody$delta';
      final ref = jsonPayload['textContent'] is Map ? (jsonPayload['textContent'] as Map)['contentRef'] as String? : null;
      _replaceMessage(messageMap: messageMap, orderedMessages: orderedMessages,
        message: ChatMessageModel(id: id, type: 'system', tag: AppText.current('思考'),
          text: ended ? AppText.current(jsonPayload['status'] == 'cancelled' ? '思考已中断'
            : jsonPayload['status'] == 'failed' ? '思考未完成' : '思考完成') : body,
          timestamp: existing?.timestamp ?? event.timestamp,
          details: [ChatMessageDetail(title: AppText.current('思考过程'), body: body, contentRef: ref),
            if (jsonPayload['textTruncated'] == true) ChatMessageDetail(title: AppText.current('提示'),
              body: AppText.current(ref == null ? '思考预览已截断，完整内容未保留' : '思考较长，已显示预览'))],
          isComplete: ended, eventType: eventType,
          eventStatus: jsonPayload['status']?.toString() ?? (ended ? 'completed' : 'streaming'),
          eventLevel: jsonPayload['level'] is String ? jsonPayload['level'] as String : null,
          turnId: jsonPayload['turnId']?.toString()));
      return;
    }

    if (eventType == 'pi-agent/inputStatus') {
      final id = jsonPayload['inputId']?.toString() ?? '';
      final status = jsonPayload['status']?.toString();
      final label = switch (status) {
        'queued' => jsonPayload['mode'] == 'followUp' ? '输入已排队' : '插话已提交',
        'sent' => '输入已送入模型',
        'cancelled' => '输入未处理，已取消',
        'failed' => '输入未送入，请重试',
        _ => '',
      };
      if (id.isEmpty || label.isEmpty) return;
      _replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: 'pi-input-${jsonPayload['turnId']}-$id',
          type: 'system', text: AppText.current(label), timestamp: event.timestamp,
          isComplete: status != 'queued', eventType: eventType,
          eventStatus: status,
          eventLevel: jsonPayload['level'] is String ? jsonPayload['level'] as String : null,
          turnId: jsonPayload['turnId']?.toString(),
        ),
      );
      return;
    }

    if (eventType == 'item/commandExecution/outputDelta') {
      final itemId = jsonPayload['itemId']?.toString();
      if (itemId == null || itemId.isEmpty) {
        return;
      }

      final liveOutputTitle = AppText.current('实时输出');
      final existing = messageMap[itemId];
      // 历史完成快照可能先到；迟到输出不能复活工具或覆盖最终退出码。
      if (existing?.isComplete == true &&
          jsonPayload['sourceProvider'] != 'deepseek-harness') {
        return;
      }
      final outputChunk = chunk.isEmpty
          ? (jsonPayload['delta']?.toString() ?? '')
          : chunk;
      final previousOutput =
          existing?.details
              ?.firstWhere(
                (detail) => detail.title == liveOutputTitle,
                orElse: () =>
                    ChatMessageDetail(title: liveOutputTitle, body: ''),
              )
              .body ??
          '';
      final mergedOutput = '$previousOutput$outputChunk';
      final isDeepSeekHarness =
          jsonPayload['sourceProvider']?.toString() == 'deepseek-harness';
      if (isDeepSeekHarness) {
        final toolName = jsonPayload['toolName']?.toString().trim() ?? '';
        final summary = jsonPayload['summary']?.toString().trim() ?? '';
        final command = jsonPayload['command']?.toString().trim() ?? '';
        final path = jsonPayload['path']?.toString().trim() ?? '';
        _replaceMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message:
              (existing ??
                      ChatMessageModel(
                        id: itemId,
                        type: 'command',
                        tag: toolName.isEmpty
                            ? AppText.current('工具')
                            : toolName,
                        text: summary.isNotEmpty
                            ? summary
                            : AppText.current('工具执行结果'),
                        timestamp: event.timestamp,
                        isComplete: false,
                        eventType: eventType,
                        turnId: jsonPayload['turnId']?.toString(),
                      ))
                  .copyWith(
                    isComplete: true,
                    replaceEventMetadata: true,
                    eventLevel: jsonPayload['level'] is String ? jsonPayload['level'] as String : null,
                    toolType: normalizeSessionToolType(toolName),
                    eventStatus: jsonPayload['status']?.toString() ?? 'completed',
                    command: jsonPayload['command'] is String ? jsonPayload['command'] as String : null,
                    exitCode: jsonPayload['exitCode'] is int ? jsonPayload['exitCode'] as int : null,
                    details: [
                      if (command.isNotEmpty)
                        ChatMessageDetail(
                          title: AppText.current('命令'),
                          body: command,
                        ),
                      if (path.isNotEmpty)
                        ChatMessageDetail(
                          title: AppText.current('路径'),
                          body: path,
                        ),
                      ChatMessageDetail(
                        title: liveOutputTitle,
                        body: mergedOutput.trim().isEmpty
                            ? AppText.current('暂无输出')
                            : mergedOutput,
                        isExpandedByDefault: true,
                      ),
                    ],
                  ),
        );
        return;
      }
      _replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message:
            (existing ??
                    ChatMessageModel(
                      id: itemId,
                      type: 'command',
                      tag: AppText.current('输出流'),
                      text: AppText.current('命令执行中'),
                      timestamp: event.timestamp,
                      isComplete: false,
                      eventType: eventType,
                    ))
                .copyWith(
                  text: existing?.text ?? AppText.current('命令执行中'),
                  isComplete: false,
                  toolType: existing?.toolType ?? 'shell',
                  eventStatus: jsonPayload['status']?.toString() ?? existing?.eventStatus ?? 'inProgress',
                  eventLevel: jsonPayload['level'] is String ? jsonPayload['level'] as String : null,
                  command: jsonPayload['command'] is String ? jsonPayload['command'] as String : null,
                  exitCode: jsonPayload['exitCode'] is int ? jsonPayload['exitCode'] as int : null,
                  turnId: jsonPayload['turnId']?.toString(),
                  details: _buildEventDetails(
                    event,
                    jsonPayload: jsonPayload,
                    leading: [
                      ChatMessageDetail(
                        title: liveOutputTitle,
                        body: mergedOutput.trim().isEmpty
                            ? AppText.current('暂无输出')
                            : mergedOutput,
                        isExpandedByDefault: true,
                      ),
                    ],
                  ),
                ),
      );
      return;
    }

    if (eventType == 'item/completed') {
      final item =
          (jsonPayload['item'] as Map?)?.cast<String, dynamic>() ?? const {};
      final itemType = item['type']?.toString();
      final itemId = item['id']?.toString();

      if (itemType == 'agentMessage' && itemId != null && itemId.isNotEmpty) {
        final rawRequest = item['inputRequest'];
        if (rawRequest is Map) {
          _upsertInputRequest(
            rawRequest.cast<String, dynamic>(),
            event,
            messageMap,
            orderedMessages,
          );
          return;
        }
        if (messageMap[itemId]?.isInputRequest == true) return;
        final turnId = jsonPayload['turnId']?.toString();
        final legacyDeltaId = turnId == null || turnId.isEmpty
            ? null
            : 'claude-delta-$turnId';
        final finalText = item['text']?.toString() ?? '';
        final contentBlocks = AssistantContentBlockModel.parseList(
          item['contentBlocks'],
        );
        final existing =
            messageMap[itemId] ??
            (legacyDeltaId == null ? null : messageMap[legacyDeltaId]);
        if (existing != null && existing.id != itemId) {
          _removeMessage(
            messageMap: messageMap,
            orderedMessages: orderedMessages,
            messageId: existing.id,
          );
        }
        final generatedImages =
            existing?.generatedImages ?? const <GeneratedChatImageModel>[];
        final completedText = finalText.isNotEmpty
            ? _completedAssistantText(existing?.text ?? '', finalText, item['textTruncated'] == true)
            : existing?.text ?? '';
        final effectiveText = stripGeneratedImageMarkdown(
          completedText,
          generatedImages,
        );
        final updated =
            (existing ??
                    ChatMessageModel(
                      id: itemId,
                      type: 'assistant',
                      text: '',
                      timestamp: event.timestamp,
                      isComplete: false,
                      eventType: eventType,
                      turnId: turnId,
                    ))
                .copyWith(
                  id: itemId,
                  text: effectiveText,
                  isComplete: true,
                  turnId: turnId,
                  assistantPhase: item['phase']?.toString(),
                  contentRef: item['textContent'] is Map ? (item['textContent'] as Map)['contentRef'] as String? : null,
                  isTextTruncated: item['textTruncated'] == true,
                  generatedImages: generatedImages,
                  contentBlocks: contentBlocks,
                );
        _replaceMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: updated,
        );
        return;
      }

      if (itemType == 'commandExecution') {
        final command = item['command']?.toString() ?? AppText.current('未知命令');
        final output = item['aggregatedOutput']?.toString() ?? '';
        final exitCode = item['exitCode']?.toString() ?? AppText.current('未知');
        final messageId = itemId ?? 'command-${event.timestamp}';
        _replaceMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: messageId,
            type: 'command',
            tag: _classifyCommandTag(command),
            toolType: 'shell',
            eventStatus: item['status']?.toString() ?? 'completed',
            eventLevel: item['level'] is String ? item['level'] as String : null,
            command: item['command'] is String ? item['command'] as String : null,
            exitCode: item['exitCode'] is int ? item['exitCode'] as int : null,
            turnId: jsonPayload['turnId']?.toString(),
            text: _summarizeCommand(command),
            timestamp: event.timestamp,
            isComplete: true,
            eventType: eventType,
            details: [
              ChatMessageDetail(title: AppText.current('命令'), body: command),
              ChatMessageDetail(
                title: AppText.current('输出'),
                body: output.isEmpty ? AppText.current('无输出') : output,
              ),
              ChatMessageDetail(title: AppText.current('退出码'), body: exitCode),
              ..._buildEventDetails(
                event,
                jsonPayload: jsonPayload,
                leading: [
                  if ((item['phase']?.toString() ?? '').isNotEmpty)
                    ChatMessageDetail(
                      title: AppText.current('阶段'),
                      body: item['phase']!.toString(),
                    ),
                ],
              ),
            ],
          ),
        );
        return;
      }

      if (itemType == 'fileChange') {
        final changes = ((item['changes'] as List?) ?? const [])
            .map((entry) => (entry as Map).cast<String, dynamic>())
            .toList();
        final summary = changes.isEmpty
            ? AppText.current('文件变更')
            : AppText.fileChangeItems(changes.length);
        final detailBody = changes
            .map((change) {
              final path =
                  change['path']?.toString() ?? AppText.current('未知路径');
              final diff = change['diff']?.toString() ?? '';
              return '$path\n$diff';
            })
            .join('\n\n');
        final messageId = itemId ?? 'file-change-${event.timestamp}';
        _replaceMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: messageId,
            type: 'command',
            tag: AppText.current('代码变更'),
            toolType: 'file-change',
            eventStatus: item['status']?.toString() ?? 'completed',
            eventLevel: item['level'] is String ? item['level'] as String : null,
            turnId: jsonPayload['turnId']?.toString(),
            text: _summarizeFileChanges(changes),
            timestamp: event.timestamp,
            isComplete: true,
            eventType: eventType,
            details: [
              ChatMessageDetail(title: AppText.current('摘要'), body: summary),
              ChatMessageDetail(
                title: AppText.current('变更详情'),
                body: detailBody.isEmpty ? AppText.current('无明细') : detailBody,
                isExpandedByDefault: true,
              ),
              ..._buildEventDetails(event, jsonPayload: jsonPayload),
            ],
          ),
        );
        return;
      }

      if (itemType == 'reasoning') {
        final body = _extractReasoningItemText(item);
        if (body.isEmpty) {
          return;
        }
        final id = 'reasoning-${itemId ?? event.timestamp}';
        final existing = messageMap[id];
        final status = item['status']?.toString() ?? 'completed';
        final ref = item['textContent'] is Map
            ? (item['textContent'] as Map)['contentRef'] as String?
            : null;
        _replaceMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: id,
            type: 'system',
            tag: AppText.current('思考'),
            text: AppText.current(
              status == 'cancelled'
                  ? '思考已中断'
                  : status == 'failed'
                  ? '思考未完成'
                  : '思考完成',
            ),
            timestamp: existing?.timestamp ?? event.timestamp,
            details: [
              ChatMessageDetail(
                title: AppText.current('思考过程'),
                body: body,
                contentRef: ref,
              ),
              if (item['textTruncated'] == true)
                ChatMessageDetail(
                  title: AppText.current('提示'),
                  body: AppText.current(
                    ref == null ? '思考预览已截断，完整内容未保留' : '思考较长，已显示预览',
                  ),
                ),
            ],
            isComplete: true,
            eventType: 'reasoning',
            eventStatus: status,
            eventLevel: item['level'] is String
                ? item['level'] as String
                : null,
            turnId: jsonPayload['turnId']?.toString(),
          ),
        );
        return;
      }
    }

    if (eventType == 'turn/diff/updated') {
      final diff = jsonPayload['diff']?.toString() ?? chunk;
      _upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: 'diff-${event.timestamp}',
          type: 'command',
          tag: AppText.current('代码变更'),
          toolType: 'file-change',
          eventStatus: jsonPayload['status']?.toString(),
          text: _truncateInline(
            summarizeChangedFilePaths(unifiedDiffFilePaths(diff)),
            maxLength: 64,
          ),
          timestamp: event.timestamp,
          isComplete: true,
          eventType: eventType,
          turnId: jsonPayload['turnId']?.toString(),
          details: [
            ChatMessageDetail(
              title: AppText.current('Diff 详情'),
              body: diff.isEmpty ? AppText.current('无 diff 内容') : diff,
              isExpandedByDefault: true,
            ),
            ..._buildEventDetails(event, jsonPayload: jsonPayload),
          ],
        ),
      );
      return;
    }

    if (eventType == 'foreground/approval-alert') {
      final summary = jsonPayload['summary']?.toString().trim() ?? '';
      final reason = jsonPayload['reason']?.toString().trim() ?? '';
      final lines = <String>[AppText.current('检测到新的待授权操作，请先完成确认后再继续执行。')];
      if (summary.isNotEmpty) {
        lines.add('${AppText.current('待确认内容：')}$summary');
      }
      if (reason.isNotEmpty) {
        lines.add('${AppText.current('触发原因：')}$reason');
      }

      _upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: 'foreground-approval-${event.sessionId}-${event.timestamp}',
          type: 'system',
          text: lines.join('\n'),
          timestamp: event.timestamp,
          isComplete: true,
          eventType: eventType,
        ),
      );
      return;
    }

    if ((eventType ?? '').startsWith('warning') ||
        (eventType ?? '').startsWith('error')) {
      final summaryText = _summarizeWarningOrErrorEvent(
        eventType: eventType ?? '',
        chunk: chunk,
        jsonPayload: jsonPayload,
        payload: payload.cast<String, dynamic>(),
      );
      if ((eventType ?? '').startsWith('warning') &&
          isContextCompactionAdvisory(summaryText)) {
        // 原生完成后紧随的提醒已在完成卡片详情中展示；独立提醒不当作完成证据。
        if (orderedMessages.isNotEmpty &&
            orderedMessages.last.eventType == 'context/compaction/completed') {
          return;
        }
        _upsertMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          message: ChatMessageModel(
            id: 'system-${event.timestamp}',
            type: 'system',
            text: AppText.current('对话较长，回答准确性可能下降'),
            timestamp: event.timestamp,
            isComplete: true,
            eventType: 'context/compaction-advisory',
            eventLevel: 'warning',
            details: [
              ChatMessageDetail(
                title: AppText.current('说明'),
                body: AppText.current(contextCompactionNote),
              ),
            ],
          ),
        );
        return;
      }
      _upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: 'system-${event.timestamp}',
          type: 'system',
          text: summaryText,
          eventLevel: (eventType ?? '').startsWith('error') ? 'error' : 'warning',
          eventStatus: jsonPayload['status']?.toString(),
          timestamp: event.timestamp,
          isComplete: true,
          eventType: eventType,
          details: _buildEventDetails(event, jsonPayload: jsonPayload),
        ),
      );
      return;
    }
  }

  void _interruptPendingEvents(
    Map<String, ChatMessageModel> messageMap,
    List<ChatMessageModel> orderedMessages, {
    String? turnId,
    String status = '',
  }) {
    // 只在轮次/会话结束时线性扫描一次，不在每个流式 delta 上重复扫描。
    for (var index = 0; index < orderedMessages.length; index++) {
      final message = orderedMessages[index];
      if (turnId != null && message.turnId != turnId) continue;
      final interrupted = message.eventType == 'context/compaction/running'
          ? contextCompactionMessage(id: message.id, timestamp: message.timestamp,
              turnId: message.turnId, status: 'cancelled')
          : interruptPiEventMessage(message, status);
      if (interrupted != null) {
        orderedMessages[index] = interrupted;
        messageMap[message.id] = interrupted;
      }
    }
  }

  ChatMessageModel _buildScheduleDraftMessage(
    ScheduleDraftModel draft, {
    required String timestamp,
    String eventType = 'schedule-draft',
  }) {
    return ChatMessageModel(
      id: 'schedule-draft-${draft.id}',
      type: 'schedule-draft',
      text: draft.input?.name ?? draft.operation,
      timestamp: timestamp,
      isComplete: true,
      eventType: eventType,
      scheduleDraft: draft,
    );
  }

  List<WorkspaceFileReferenceModel> _parseWorkspaceFileRefs(Object? value) {
    if (value is! List) {
      return const [];
    }

    return value
        .whereType<Map>()
        .map(
          (item) => WorkspaceFileReferenceModel.fromJson(
            item.cast<String, dynamic>(),
          ),
        )
        .where((item) => item.path.trim().isNotEmpty)
        .toList(growable: false);
  }

  List<SessionAttachmentModel> _parseAttachments(Object? value) {
    if (value is! List) {
      return const [];
    }

    return value
        .whereType<Map>()
        .map(
          (item) =>
              SessionAttachmentModel.fromJson(item.cast<String, dynamic>()),
        )
        .toList();
  }

  bool _shouldSkipDuplicatedFinishMessage({
    required List<ChatMessageModel> orderedMessages,
    required String text,
  }) {
    if (orderedMessages.isEmpty) {
      return false;
    }

    final lastMessage = orderedMessages.last;
    return lastMessage.isSystem && lastMessage.text == text;
  }

  void _upsertMessage({
    required Map<String, ChatMessageModel> messageMap,
    required List<ChatMessageModel> orderedMessages,
    required ChatMessageModel message,
  }) {
    final existing = messageMap[message.id];
    if (existing != null) {
      _replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: message,
      );
      return;
    }

    messageMap[message.id] = message;
    orderedMessages.add(message);
  }

  void _replaceMessage({
    required Map<String, ChatMessageModel> messageMap,
    required List<ChatMessageModel> orderedMessages,
    required ChatMessageModel message,
  }) {
    messageMap[message.id] = message;
    final index = orderedMessages.indexWhere((item) => item.id == message.id);
    if (index >= 0) {
      orderedMessages[index] = message;
    } else {
      orderedMessages.add(message);
    }
  }

  void _removeMessage({
    required Map<String, ChatMessageModel> messageMap,
    required List<ChatMessageModel> orderedMessages,
    required String messageId,
  }) {
    messageMap.remove(messageId);
    orderedMessages.removeWhere((message) => message.id == messageId);
  }

  ChatMessageModel _buildApprovalRequestedMessage(GatewayEvent event) {
    final payload = event.payload ?? const <String, dynamic>{};
    final approval =
        (payload['approval'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};
    final summary = approval['summary']?.toString().trim() ?? '';
    final reason = approval['reason']?.toString().trim() ?? '';
    final lines = <String>[AppText.current('检测到新的授权申请，请先确认后再继续执行。')];
    if (summary.isNotEmpty) {
      lines.add('${AppText.current('待确认内容：')}$summary');
    }
    if (reason.isNotEmpty) {
      lines.add('${AppText.current('触发原因：')}$reason');
    }

    return ChatMessageModel(
      id: 'approval-requested-${approval['id'] ?? event.timestamp}',
      type: 'system',
      text: lines.join('\n'),
      timestamp: event.timestamp,
      isComplete: true,
      eventType: event.type,
      details: _buildEventDetails(
        event,
        jsonPayload: approval,
        leading: [
          if ((approval['command']?.toString() ?? '').isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('命令'),
              body: approval['command'].toString(),
            ),
          if ((approval['cwd']?.toString() ?? '').isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('工作目录'),
              body: approval['cwd'].toString(),
            ),
          if ((approval['requestMethod']?.toString() ?? '').isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('授权类型'),
              body: approval['requestMethod'].toString(),
            ),
          if ((approval['sourceEventType']?.toString() ?? '').isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('来源事件'),
              body: approval['sourceEventType'].toString(),
            ),
        ],
      ),
    );
  }

  ChatMessageModel _buildApprovalResolvedMessage(GatewayEvent event) {
    final payload = event.payload ?? const <String, dynamic>{};
    final approval =
        (payload['approval'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};
    final summary = approval['summary']?.toString().trim() ?? '';
    final decision =
        payload['decision']?.toString().trim() ??
        approval['status']?.toString().trim() ??
        '';
    final decisionNote = approval['decisionNote']?.toString().trim() ?? '';
    final lines = <String>[];

    // 这里需要把“手动点了总是允许”和“后续自动放行”区分开，
    // 否则用户只能看到一条模糊的 approved，不知道规则是否真的生效。
    if (decisionNote == 'auto-approved-for-workspace') {
      lines.add(AppText.current('该授权已按当前项目规则自动放行。'));
    } else if (decisionNote == 'always-approved-for-workspace') {
      lines.add(AppText.current('该授权已处理，并已加入当前项目的自动允许规则。'));
    } else if (decision == 'approved') {
      lines.add(AppText.current('该授权已批准，本轮继续执行。'));
    } else if (decision == 'rejected') {
      lines.add(AppText.current('该授权已拒绝，本轮已停止继续执行。'));
    } else {
      lines.add(AppText.current('该授权状态已更新。'));
    }

    if (summary.isNotEmpty) {
      lines.add('${AppText.current('处理内容：')}$summary');
    }

    return ChatMessageModel(
      id: 'approval-resolved-${approval['id'] ?? event.timestamp}-${decisionNote.isEmpty ? decision : decisionNote}',
      type: 'system',
      text: lines.join('\n'),
      timestamp: event.timestamp,
      isComplete: true,
      eventType: event.type,
      details: _buildEventDetails(
        event,
        jsonPayload: approval,
        leading: [
          if ((approval['resolvedAt']?.toString() ?? '').isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('处理时间'),
              body: approval['resolvedAt'].toString(),
            ),
          if ((approval['command']?.toString() ?? '').isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('命令'),
              body: approval['command'].toString(),
            ),
          if ((approval['cwd']?.toString() ?? '').isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('工作目录'),
              body: approval['cwd'].toString(),
            ),
        ],
      ),
    );
  }

  void _upsertInputRequest(
    Map<String, dynamic> json,
    GatewayEvent event,
    Map<String, ChatMessageModel> messageMap,
    List<ChatMessageModel> orderedMessages,
  ) {
    final request = InputRequestModel.fromJson(json);
    if (request.id.isEmpty || request.questions.isEmpty) return;
    final existing = messageMap[request.messageId];
    // 原生 completed 可能携带旧快照，已确认回答不得被还原成待回答。
    final previous = existing?.inputRequest;
    if (previous != null && identical(previous.latest(request), previous)) {
      return;
    }
    _upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: request.messageId,
        type: 'input-request',
        text: request.questions.map((q) => q.question).join('\n\n'),
        timestamp:
            existing?.timestamp ??
            (request.createdAt.isEmpty ? event.timestamp : request.createdAt),
        isComplete: true,
        eventType: 'input-request',
        turnId: request.turnId,
        inputRequest: request,
      ),
    );
  }
}
