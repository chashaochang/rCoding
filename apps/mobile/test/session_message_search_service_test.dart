import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/services/session_message_search_service.dart';

void main() {
  const service = SessionMessageSearchService();

  test('搜索只读已经加载的消息并保留真实 ID', () async {
    final messages = [_message('one', 'Hello 世界'), _message('two', '无关内容')];
    final hits = await service.search(messages: messages, query: ' hello ');
    expect(hits.map((hit) => hit.eventKey), ['one']);
    expect(hits.single.text, 'Hello 世界');
    expect(messages, hasLength(2));
  });

  test('同文不同消息不去重，搜索结果沿用显示顺序', () async {
    final hits = await service.search(
      messages: [_message('one', '继续'), _message('two', '继续')],
      query: '继续',
    );
    expect(hits.map((hit) => hit.eventKey), ['one', 'two']);
  });

  test('空关键词不扫描正文', () async {
    final messages = Iterable<ChatMessageModel>.generate(
      10,
      (_) => throw StateError('不应遍历'),
    );
    expect(await service.search(messages: messages, query: '  '), isEmpty);
  });

  test('结果达到 200 条后停止扫描，不做额外历史读取', () async {
    var visited = 0;
    final messages = Iterable<ChatMessageModel>.generate(20000, (index) {
      visited += 1;
      return _message('message-$index', '命中内容');
    });
    final hits = await service.search(messages: messages, query: '命中');
    expect(hits, hasLength(200));
    expect(visited, 200);
  });
}

ChatMessageModel _message(String id, String text) => ChatMessageModel(
  id: id,
  type: 'user',
  text: text,
  timestamp: '2026-09-30T10:00:00Z',
  isComplete: true,
);
