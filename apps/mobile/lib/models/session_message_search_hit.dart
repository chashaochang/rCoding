/// 对唯一 Store 中已加载消息的搜索结果，不携带另一份历史窗口或游标。
class SessionMessageSearchHit {
  const SessionMessageSearchHit({
    required this.eventKey,
    required this.timestamp,
    required this.kind,
    required this.text,
  });

  final String eventKey;
  final String timestamp;
  final String kind;
  final String text;
}
