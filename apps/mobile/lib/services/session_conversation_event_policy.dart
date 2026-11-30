import '../models/gateway_event.dart';

/// 连接/心跳时间不代表会话正文已同步，不能进入历史或成为 after 的进度。
/// 旧协议可能缺少 sessionId，因此仅拒绝明确属于其他会话的事件。
bool isSessionConversationEvent(GatewayEvent event, {String? sessionId}) {
  if (event.type == 'gateway-ready' || event.type == 'pong') {
    return false;
  }
  return sessionId == null ||
      event.sessionId == null ||
      event.sessionId == sessionId;
}

/// 旧缓存没有可靠的连续同步水位时，从最早保留事件保守重叠追赶。
/// 不能取最新事件时间：它可能是重连后抢先到达的实时消息。
String? conservativeSessionEventCursor(Iterable<GatewayEvent> events) {
  String? earliest;
  DateTime? earliestTime;
  for (final event in events) {
    if (!isSessionConversationEvent(event)) {
      continue;
    }
    final time = DateTime.tryParse(event.timestamp);
    if (time != null && (earliestTime == null || time.isBefore(earliestTime))) {
      earliest = event.timestamp;
      earliestTime = time;
    }
  }
  return earliest;
}
