import 'package:flutter/widgets.dart';

/// 页面通过注册表复用同一个 GlobalKey，让懒列表前插后仍能追踪原条目。
/// 键同时记录会话 ID，便于排查多会话 Tab 之间的身份冲突。
final class HistoryConversationEntryKey
    extends GlobalKey<State<StatefulWidget>> {
  const HistoryConversationEntryKey(this.sessionId, this.entryId)
    : super.constructor();

  final String sessionId;
  final String entryId;
}
