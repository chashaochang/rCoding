import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/services/session_optimistic_input.dart';

void main() {
  test('pending 用户消息使用同一个 ID 插入并可准确回滚', () {
    final pending = buildPendingUserMessage(
      id: 'pending-user-1',
      prompt: '继续执行',
      timestamp: '2026-07-30T01:00:00.000Z',
    );

    expect(pending.id, 'pending-user-1');
    expect(pending.isUser, isTrue);
    expect(pending.isComplete, isFalse);

    final messages = removeOptimisticMessageById(<ChatMessageModel>[
      pending,
    ], pending.id);
    expect(messages, isEmpty);
  });
}
