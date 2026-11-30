import 'dart:convert';

import '../models/chat_message.dart';
import '../models/session_conversation_render_row.dart';
import '../models/session_subagent_snapshot.dart';

/// 历史展示边界独立于活动快照的 20 项限制。
const maxDisplayAgentRelationships = 200;

class SessionAgentRelationshipEntry {
  const SessionAgentRelationshipEntry({
    required this.id,
    this.sourceIndex,
    this.agents = const [],
    this.parentTurnId,
    this.originToolCallId,
  });
  final String id;
  final int? sourceIndex;
  final List<SessionSubagentModel> agents;
  final String? parentTurnId;
  final String? originToolCallId;

  bool get isLegacyTurnGroup =>
      agents.isNotEmpty && parentTurnId != null && originToolCallId == null;
}

class SessionAgentRelationshipProjection {
  const SessionAgentRelationshipProjection({
    required this.entries,
    required this.unassigned,
  });

  final List<SessionAgentRelationshipEntry> entries;

  /// 没有可信锚点的任务只供目录/详情消费，不能追加到对话末尾。
  final List<SessionSubagentModel> unassigned;
}

String? _normalizedId(String? value) {
  final normalized = value?.trim();
  return normalized == null || normalized.isEmpty ? null : normalized;
}

/// 使用结构编码，防止轮次/调用 ID 自带分隔符时产生碰撞。
String? agentRelationshipLaunchKey(String? turnId, String? callId) {
  final turn = _normalizedId(turnId);
  final call = _normalizedId(callId);
  return turn == null || call == null ? null : jsonEncode([turn, call]);
}

bool isAgentLaunchMessage(ChatMessageModel message) =>
    !message.isUser &&
    !message.isAssistant &&
    message.agentLaunch &&
    agentRelationshipLaunchKey(message.turnId, message.callId) != null;

/// 一次 O(消息行 + 200) 索引，仅挂原始调用或可信父轮次首行。
/// 不使用子任务 turnId、snapshot.turnId、显示消息 ID 或阶段末尾猜测来源。
SessionAgentRelationshipProjection projectAgentRelationships(
  List<SessionConversationRenderRow> rows,
  List<SessionSubagentModel> agents,
) {
  final anchors = <String, int>{};
  final firstRows = <String, int>{};
  final origins = <String, String>{};
  final calls = {
    for (final agent in agents.take(maxDisplayAgentRelationships))
      agentRelationshipLaunchKey(agent.parentTurnId, agent.originToolCallId),
  };
  for (var i = 0; i < rows.length; i++) {
    final row = rows[i];
    final message = switch (row) {
      SessionConversationMessageRow(:final message) => message,
      SessionConversationProcessMessageRow(:final message) => message,
      _ => null,
    };
    final turn = _rowTurnId(row) ?? _normalizedId(message?.turnId);
    if (turn != null) {
      firstRows.putIfAbsent(turn, () => i);
    }
    if (message != null && isAgentLaunchMessage(message)) {
      final key = agentRelationshipLaunchKey(message.turnId, message.callId)!;
      // 同一调用若存在开始/完成两行，始终选择首条，后续回执不移动卡片。
      if (calls.contains(key)) {
        anchors.putIfAbsent(message.turnId!, () => i);
        origins.putIfAbsent(message.turnId!, () => message.callId!);
      }
    }
  }
  final groups = <String, List<SessionSubagentModel>>{};
  final unassigned = <SessionSubagentModel>[];
  for (final agent in agents.take(maxDisplayAgentRelationships)) {
    final turn = _normalizedId(agent.parentTurnId);
    if (turn == null) {
      unassigned.add(agent);
      continue;
    }
    groups.putIfAbsent(turn, () => []).add(agent);
  }
  final insertions = <int, List<SessionAgentRelationshipEntry>>{};
  for (final group in groups.entries) {
    final index =
        anchors[group.key] ??
        (group.value.any((a) => a.originToolCallId == null)
            ? firstRows[group.key]
            : null);
    if (index == null) {
      unassigned.addAll(group.value);
      continue;
    }
    insertions
        .putIfAbsent(index, () => [])
        .add(
          SessionAgentRelationshipEntry(
            id: 'agent-relationships:${jsonEncode(group.key)}',
            agents: List.unmodifiable(group.value),
            parentTurnId: group.key,
            originToolCallId: origins[group.key],
          ),
        );
  }
  return SessionAgentRelationshipProjection(
    entries: List.unmodifiable([
      for (var i = 0; i < rows.length; i++) ...[
        SessionAgentRelationshipEntry(id: rows[i].id, sourceIndex: i),
        ...?insertions[i],
      ],
    ]),
    unassigned: List.unmodifiable(unassigned),
  );
}

String? _rowTurnId(SessionConversationRenderRow row) {
  if (row is SessionConversationTurnFilesRow) return row.turnId;
  if (!row.id.startsWith('turn:')) return null;
  final suffix = switch (row) {
    SessionConversationProcessHeaderRow(:final stage) =>
      ':stage:${stage.id}:process-header',
    SessionConversationMessageRow(:final message) when message.isUser =>
      ':user:${message.id}',
    _ => null,
  };
  if (suffix != null && row.id.endsWith(suffix)) {
    return _normalizedId(row.id.substring(5, row.id.length - suffix.length));
  }
  return null;
}
