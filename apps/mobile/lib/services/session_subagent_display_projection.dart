import '../models/gateway_event.dart';
import '../models/session_subagent_snapshot.dart';

/// 展示目录独立聚合已加载历史，不扩大 reducer 的实时 20 条快照。
class SessionSubagentDisplayProjection {
  static const int maxReplayEvents = 10000;
  static const int maxDisplayAgents = 200;

  int? _revision;
  String? _sessionId;
  String? _provider;
  SessionSubagentSnapshotModel? _latest;
  SessionSubagentSnapshotModel? _result;

  /// revision 必须随已加载事件变化递增；缓存命中不访问事件列表。
  SessionSubagentSnapshotModel? project({
    required int revision,
    required List<GatewayEvent> events,
    required String provider,
    required String sessionId,
    SessionSubagentSnapshotModel? latest,
  }) {
    if (_revision == revision &&
        _sessionId == sessionId &&
        _provider == provider &&
        identical(_latest, latest)) {
      return _result;
    }

    final start = events.length > maxReplayEvents
        ? events.length - maxReplayEvents
        : 0;
    final replay = events.sublist(start);
    if (latest != null) {
      // 将实时快照放进同一次原始合并，最后才执行 provider 兼容父锚恢复。
      // 若先恢复历史假锚再 merge，新 turn/thread 会错误继承上次展示的父锚。
      replay.add(
        GatewayEvent(
          type: 'session-subagents-updated',
          timestamp: latest.updatedAt,
          sessionId: latest.sessionId,
          payload: {
            'sessionId': latest.sessionId,
            'threadId': latest.threadId,
            'turnId': latest.turnId,
            'parentWaiting': latest.parentWaiting,
            'agents': [for (final agent in latest.agents) _agentJson(agent)],
          },
        ),
      );
    }
    final result = SessionSubagentSnapshotModel.fromEvents(
      replay,
      limit: maxDisplayAgents,
      provider: provider,
    );
    _revision = revision;
    _sessionId = sessionId;
    _provider = provider;
    _latest = latest;
    _result = result;
    return result;
  }

  // 仅转换最多 20 条实时记录，不修改模型，也不把展示恢复值写回实时快照。
  static Map<String, dynamic> _agentJson(SessionSubagentModel agent) => {
    'id': agent.id,
    'name': agent.name,
    'status': agent.status,
    'revision': agent.revision,
    'role': agent.role,
    'task': agent.task,
    'summary': agent.summary,
    'result': agent.result,
    'error': agent.error,
    'threadId': agent.threadId,
    'turnId': agent.turnId,
    'parentTurnId': agent.parentTurnId,
    'originToolCallId': agent.originToolCallId,
    'toolCallCount': agent.toolCallCount,
    'lastToolActivityAt': agent.lastToolActivityAt?.toUtc().toIso8601String(),
    'activityType': agent.activityType,
    'activitySummary': agent.activitySummary,
    'lastActivityAt': agent.lastActivityAt,
    'updatedAt': agent.updatedAt,
  };
}
