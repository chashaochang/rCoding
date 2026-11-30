import '../models/chat_message.dart';
import '../models/session_plan_snapshot.dart';

/// 将执行计划快照投影为对话流内联卡片消息，供事件与 Timeline 两条链路共用。
ChatMessageModel buildInlinePlanMessage(
  SessionPlanSnapshotModel snapshot, {
  required String eventType,
  String? turnId,
}) {
  final effectiveTurnId = (turnId ?? snapshot.turnId).trim();
  final summary =
      snapshot.activeStep?.step ??
      '${snapshot.completedCount}/${snapshot.totalCount}';
  return ChatMessageModel(
    id: 'plan-${snapshot.canonicalKey}',
    type: 'plan',
    text: summary,
    timestamp: snapshot.updatedAt,
    isComplete: snapshot.isCompleted,
    eventType: eventType,
    turnId: effectiveTurnId.isEmpty ? null : effectiveTurnId,
    planSnapshot: snapshot,
  );
}

/// 合并同一计划卡片的两个来源快照，保留更新进度更高的版本。
ChatMessageModel mergeInlinePlanMessage(
  ChatMessageModel current,
  ChatMessageModel incoming,
) {
  final currentPlan = current.planSnapshot;
  final incomingPlan = incoming.planSnapshot;
  if (currentPlan == null || incomingPlan == null) {
    return incoming;
  }
  final winning = currentPlan.latest(incomingPlan);
  if (identical(winning, currentPlan)) {
    return current;
  }
  return buildInlinePlanMessage(
    winning,
    eventType: incoming.eventType ?? current.eventType ?? 'session-plan-updated',
    turnId: incoming.turnId ?? current.turnId,
  );
}
