import 'chat_message.dart';
import 'session_change.dart';
import 'session_conversation_turn.dart';
import 'session_turn_speed.dart';

/// 会话语义轮次派生出的轻量渲染行。
///
/// 行对象只引用已有模型，不复制正文、命令输出或 Diff，避免为了虚拟列表再保存
/// 一份大文本。`id` 必须在同一会话内稳定，用于懒列表复用和历史前插锚定。
sealed class SessionConversationRenderRow {
  const SessionConversationRenderRow({required this.id});

  final String id;
}

final class SessionConversationMessageRow extends SessionConversationRenderRow {
  const SessionConversationMessageRow({
    required super.id,
    required this.message,
    this.completedAnswer = false,
    this.turnSpeed,
  });

  final ChatMessageModel message;
  final bool completedAnswer;
  final SessionTurnSpeedModel? turnSpeed;
}

final class SessionConversationProcessHeaderRow
    extends SessionConversationRenderRow {
  const SessionConversationProcessHeaderRow({
    required super.id,
    required this.stage,
    required this.status,
    required this.expanded,
  });

  final SessionConversationStage stage;
  final SessionConversationTurnStatus status;
  final bool expanded;
}

final class SessionConversationProcessMessageRow
    extends SessionConversationRenderRow {
  const SessionConversationProcessMessageRow({
    required super.id,
    required this.message,
    required this.isFirst,
    required this.isLast,
  });

  final ChatMessageModel message;
  final bool isFirst;
  final bool isLast;
}

final class SessionConversationTurnFilesRow
    extends SessionConversationRenderRow {
  const SessionConversationTurnFilesRow({
    required super.id,
    required this.turnId,
    required this.totalCount,
    required this.summary,
  });

  final String turnId;
  final int totalCount;
  final SessionTurnFileChangesModel? summary;
}
