import '../models/chat_message.dart';
import '../models/session_subagent_snapshot.dart';
import '../models/gateway_event.dart';
import '../models/session_change.dart';
import '../models/session_conversation_turn.dart';
import 'session_conversation_turn_grouper.dart';

/// 对 Store 快照生成可展示轮次，并按 revision 缓存完整分组结果。
///
/// 审批、输入框、弹窗等无关 `setState` 不应反复扫描整份消息和事件。
class SessionConversationProjection {
  SessionConversationProjection({
    SessionConversationTurnGrouper grouper =
        const SessionConversationTurnGrouper(),
  }) : _grouper = grouper;

  final SessionConversationTurnGrouper _grouper;

  _ProjectionKey? _lastKey;
  List<SessionConversationEntry>? _lastEntries;
  int _debugComputationCount = 0;

  int get debugComputationCount => _debugComputationCount;

  List<SessionConversationEntry> project({
    required int revision,
    required List<ChatMessageModel> messages,
    required List<GatewayEvent> turnEvents,
    String? activeTurnId,
    DateTime? activeTurnStartedAt,
    required String sessionStatus,
    required DateTime now,
    required Set<String> hiddenMessageIds,
    List<SessionSubagentModel> displayAgents = const [],
    Map<String, int> turnFileCounts = const {},
    Map<String, SessionTurnFileChangesModel> turnFileChanges = const {},
  }) {
    final key = _ProjectionKey(
      revision: revision,
      agentOrigins: Object.hashAll(
        displayAgents
            .take(200)
            .map(
              (agent) => Object.hash(
                agent.id,
                agent.parentTurnId,
                agent.originToolCallId,
              ),
            ),
      ),
      activeTurnId: activeTurnId,
      activeTurnStartedAtMicros: activeTurnStartedAt?.microsecondsSinceEpoch,
      sessionStatus: sessionStatus,
      hiddenMessageIdsHash: Object.hashAll(
        hiddenMessageIds.toList(growable: false)..sort(),
      ),
    );
    final lastKey = _lastKey;
    // 运行中轮次带计时起点，耗时由展示层按时钟计算，now 变化不必重新分组。
    if (lastKey != null && _lastEntries != null && lastKey == key) {
      return _lastEntries!;
    }

    final entries = _grouper.group(
      messages: messages,
      displayAgents: displayAgents,
      events: turnEvents,
      activeTurnId: activeTurnId,
      activeTurnStartedAt: activeTurnStartedAt,
      sessionStatus: sessionStatus,
      now: now,
      hiddenMessageIds: hiddenMessageIds,
      turnFileCounts: turnFileCounts,
      turnFileChanges: turnFileChanges,
    );
    _lastKey = key;
    _lastEntries = entries;
    _debugComputationCount += 1;
    return entries;
  }

  void clear() {
    _lastKey = null;
    _lastEntries = null;
  }
}

class _ProjectionKey {
  const _ProjectionKey({
    required this.revision,
    required this.agentOrigins,
    required this.activeTurnId,
    required this.activeTurnStartedAtMicros,
    required this.sessionStatus,
    required this.hiddenMessageIdsHash,
  });

  final int revision;
  final int agentOrigins;
  final String? activeTurnId;
  final int? activeTurnStartedAtMicros;
  final String sessionStatus;
  final int hiddenMessageIdsHash;

  @override
  bool operator ==(Object other) {
    return other is _ProjectionKey &&
        other.revision == revision &&
        other.agentOrigins == agentOrigins &&
        other.activeTurnId == activeTurnId &&
        other.activeTurnStartedAtMicros == activeTurnStartedAtMicros &&
        other.sessionStatus == sessionStatus &&
        other.hiddenMessageIdsHash == hiddenMessageIdsHash;
  }

  @override
  int get hashCode => Object.hash(
    revision,
    agentOrigins,
    activeTurnId,
    activeTurnStartedAtMicros,
    sessionStatus,
    hiddenMessageIdsHash,
  );
}
