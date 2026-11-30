import '../models/gateway_event.dart';
import '../models/remote_session.dart';

/// 从会话状态事件中提取 Gateway 已持久化的完整会话快照。
///
/// HTTP 补齐与 WebSocket 实时流都调用这里，避免同一种终态在两条传输链路中
/// 采用不同解析规则。缺少完整 session 时保持为空，交给独立 session 快照请求兜底。
RemoteSessionModel? sessionSnapshotFromEvent(GatewayEvent event) {
  if (event.type != 'session-status' && event.type != 'session-finished') {
    return null;
  }
  final sessionJson = (event.payload?['session'] as Map?)
      ?.cast<String, dynamic>();
  if (sessionJson == null) {
    return null;
  }
  final snapshot = RemoteSessionModel.fromJson(sessionJson);
  final eventSessionId = event.sessionId?.trim() ?? '';
  if (snapshot.id.isEmpty ||
      (eventSessionId.isNotEmpty && snapshot.id != eventSessionId)) {
    return null;
  }
  return snapshot;
}
