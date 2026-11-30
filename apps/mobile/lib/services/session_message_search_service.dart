import '../models/chat_message.dart';
import '../models/session_message_search_hit.dart';

/// 搜索只读 Store 消息；更早内容由页面复用正常分页，不另起请求链。
class SessionMessageSearchService {
  const SessionMessageSearchService();

  static const int maxResults = 200;

  Future<List<SessionMessageSearchHit>> search({
    required Iterable<ChatMessageModel> messages,
    required String query,
  }) async {
    final normalized = query.trim().toLowerCase();
    if (normalized.isEmpty) return const [];
    final results = <SessionMessageSearchHit>[];
    // 输入防抖后才线性查询一次，不在实时流的关键路径建立全文索引。
    for (final message in messages) {
      if (!message.text.toLowerCase().contains(normalized)) continue;
      results.add(
        SessionMessageSearchHit(
          eventKey: message.id,
          timestamp: message.timestamp,
          kind: message.type,
          text: message.text,
        ),
      );
      if (results.length >= maxResults) break;
    }
    return results;
  }
}
