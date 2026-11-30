import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/services/session_process_summary.dart';

void main() {
  test('按首次出现顺序最多保留两个过程分类', () {
    final summary = SessionProcessSummary.fromMessages([
      _message('search', toolType: 'search'),
      _message('read', toolType: 'read'),
      _message('shell', toolType: 'shell'),
    ]);

    expect(summary.itemCount, 3);
    expect(summary.kinds, [SessionProcessKind.search, SessionProcessKind.file]);
  });

  test('相同分类不会重复占用摘要位置', () {
    final summary = SessionProcessSummary.fromMessages([
      _message('first', toolType: 'shell'),
      _message('second', toolType: 'shell'),
      _message('third', toolType: 'shell'),
    ]);

    expect(summary.kinds, [SessionProcessKind.command]);
    expect(summary.itemCount, 3);
  });

  test('未知工具和状态事件使用通用过程分类', () {
    final summary = SessionProcessSummary.fromMessages([
      _message('unknown', type: 'system', toolType: 'new-tool'),
      _message('warning', type: 'system', eventLevel: 'warning'),
    ]);

    expect(summary.kinds, [SessionProcessKind.generic]);
  });
}

ChatMessageModel _message(
  String id, {
  String type = 'command',
  String? toolType,
  String? eventLevel,
}) {
  return ChatMessageModel(
    id: id,
    type: type,
    text: id,
    timestamp: '',
    isComplete: true,
    toolType: toolType,
    eventLevel: eventLevel,
  );
}
