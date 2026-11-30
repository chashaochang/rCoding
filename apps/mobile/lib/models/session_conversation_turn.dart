import 'chat_message.dart';
import 'session_change.dart';
import 'session_turn_speed.dart';

enum SessionConversationTurnStatus {
  running,
  completed,
  failed,
  cancelled,
  unknown,
}

sealed class SessionConversationEntry {
  const SessionConversationEntry();
}

final class SessionConversationMessageEntry extends SessionConversationEntry {
  const SessionConversationMessageEntry(this.message);

  final ChatMessageModel message;
}

final class SessionConversationStage {
  const SessionConversationStage({
    required this.id,
    required this.assistantMessage,
    required this.processMessages,
    required this.elapsed,
    required this.isCurrent,
    required this.showsTurnSummary,
    this.runningSince,
    this.runningLimit,
  });

  final String id;
  final ChatMessageModel? assistantMessage;
  final List<ChatMessageModel> processMessages;
  final Duration? elapsed;
  final bool isCurrent;
  final bool showsTurnSummary;

  /// 仍在计时的阶段起点；非空时展示层按时钟实时计算耗时，不必重新分组。
  final DateTime? runningSince;
  final Duration? runningLimit;

  bool get hasProcess => processMessages.isNotEmpty;

  Duration? elapsedAt(DateTime now) =>
      liveElapsedAt(elapsed, runningSince, runningLimit, now);
}

final class SessionConversationTurnEntry extends SessionConversationEntry {
  const SessionConversationTurnEntry({
    required this.id,
    required this.userMessage,
    required this.showUserMessage,
    required this.stages,
    this.actionMessages = const [],
    required this.finalAnswer,
    required this.elapsed,
    required this.status,
    required this.isRunning,
    this.turnFileCount,
    this.turnFileChanges,
    this.turnSpeed,
    this.runningSince,
    this.runningLimit,
  });

  final String id;
  final ChatMessageModel userMessage;
  final bool showUserMessage;
  final List<SessionConversationStage> stages;
  final List<ChatMessageModel> actionMessages;
  final ChatMessageModel? finalAnswer;
  final Duration? elapsed;
  final SessionConversationTurnStatus status;
  final bool isRunning;
  final int? turnFileCount;
  final SessionTurnFileChangesModel? turnFileChanges;
  final SessionTurnSpeedModel? turnSpeed;

  /// 运行中轮次的计时起点，语义同 [SessionConversationStage.runningSince]。
  final DateTime? runningSince;
  final Duration? runningLimit;

  bool get hasProcess => stages.any((stage) => stage.hasProcess);

  Duration? elapsedAt(DateTime now) =>
      liveElapsedAt(elapsed, runningSince, runningLimit, now);
}

/// 没有计时起点时返回分组时的快照；有起点时按当前时间计算，
/// 超过可信上限时隐藏，时钟回拨时显示 0。
Duration? liveElapsedAt(
  Duration? snapshot,
  DateTime? runningSince,
  Duration? runningLimit,
  DateTime now,
) {
  if (runningSince == null) {
    return snapshot;
  }
  final elapsed = now.toUtc().difference(runningSince.toUtc());
  if (elapsed.isNegative) {
    return Duration.zero;
  }
  if (runningLimit != null && elapsed > runningLimit) {
    return null;
  }
  return elapsed;
}
