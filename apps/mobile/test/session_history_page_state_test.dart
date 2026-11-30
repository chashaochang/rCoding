import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_history_page_state.dart';

void main() {
  test('服务端声明有更多且游标推进时保留下一游标', () {
    final state = SessionHistoryPageState.fromResponse(
      requestedBefore: 'cursor-current',
      hasMore: true,
      nextBefore: ' cursor-older ',
    );

    expect(state.cursor, 'cursor-older');
    expect(state.canLoad, isTrue);
    expect(state.reachedStart, isFalse);
  });

  test('服务端返回相同游标时按到达起点处理', () {
    final state = SessionHistoryPageState.fromResponse(
      requestedBefore: 'cursor-current',
      hasMore: true,
      nextBefore: 'cursor-current',
    );

    expect(state.cursor, isNull);
    expect(state.canLoad, isFalse);
    expect(state.reachedStart, isTrue);
  });

  test('服务端返回空游标时不能继续加载', () {
    final state = SessionHistoryPageState.fromResponse(
      requestedBefore: 'cursor-current',
      hasMore: true,
      nextBefore: '  ',
    );

    expect(state.cursor, isNull);
    expect(state.canLoad, isFalse);
    expect(state.reachedStart, isTrue);
  });

  test('hasMore 为 false 时忽略 nextBefore', () {
    final state = SessionHistoryPageState.fromResponse(
      requestedBefore: 'cursor-current',
      hasMore: false,
      nextBefore: 'cursor-older',
    );

    expect(state.cursor, isNull);
    expect(state.canLoad, isFalse);
    expect(state.reachedStart, isTrue);
  });

  test('缓存中存在明确游标时可以直接恢复', () {
    final state = SessionHistoryPageState.fromCursor(' cursor-cache ');

    expect(state.cursor, 'cursor-cache');
    expect(state.canLoad, isTrue);
    expect(state.reachedStart, isFalse);
  });
}
