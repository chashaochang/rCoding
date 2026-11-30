import '../models/agent_timeline_item.dart';
import '../models/approval_request.dart';
import '../models/gateway_event.dart';
import '../models/input_request.dart';
import '../models/session_plan_snapshot.dart';
import '../models/session_subagent_snapshot.dart';
import '../models/session_token_usage.dart';

abstract final class SessionDetailStateReducer {
  static List<ApprovalRequestModel> mergeApproval(
    List<ApprovalRequestModel> current,
    ApprovalRequestModel updated,
  ) {
    final next = current.where((item) => item.id != updated.id).toList();
    next.insert(0, updated);
    return next;
  }

  static List<InputRequestModel> mergeInputRequest(
    List<InputRequestModel> current,
    InputRequestModel updated,
  ) {
    final previous = current.where((item) => item.id == updated.id).firstOrNull;
    updated = previous?.latest(updated) ?? updated;
    final next = current.where((item) => item.id != updated.id).toList();
    next.insert(0, updated);
    return next;
  }

  static SessionTokenUsageModel? tokenUsageFromEvents(
    List<GatewayEvent> events,
  ) {
    return SessionTokenUsageModel.fromEvents(events);
  }

  static SessionTokenUsageModel? mergeTokenUsageEvent(
    SessionTokenUsageModel? current,
    GatewayEvent event,
  ) {
    final eventUsage = SessionTokenUsageModel.fromEvent(event);
    if (eventUsage == null) {
      return current;
    }
    return SessionTokenUsageModel.mergeEvent(current, eventUsage);
  }

  static SessionPlanSnapshotModel? planSnapshotFromEvents(
    List<GatewayEvent> events, {
    Iterable<AgentTimelineItem> timelineItems = const [],
    required bool completeIfTerminalSession,
  }) {
    return SessionPlanSnapshotModel.fromEvents(
      events,
      timelineItems: timelineItems,
      completeIfTerminalSession: completeIfTerminalSession,
    );
  }

  static SessionSubagentSnapshotModel? subagentSnapshotFromEvents(
    List<GatewayEvent> events, {
    String? provider,
    int limit = 20,
  }) {
    return SessionSubagentSnapshotModel.fromEvents(
      events,
      provider: provider,
      limit: limit,
    );
  }
}
