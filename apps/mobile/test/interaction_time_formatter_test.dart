import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/utils/interaction_time_formatter.dart';

void main() {
  test('formatInteractionTime 今天只展示时分', () {
    expect(
      formatInteractionTime(
        '2026-06-15T14:32:00',
        now: DateTime(2026, 6, 15, 18),
      ),
      '14:32',
    );
  });

  test('formatInteractionTime 跨天展示日期和时分', () {
    expect(
      formatInteractionTime(
        '2026-06-14T23:05:00',
        now: DateTime(2026, 6, 15, 18),
      ),
      '06-14 23:05',
    );
  });

  test('formatInteractionTime 忽略无效时间', () {
    expect(formatInteractionTime(''), '');
    expect(formatInteractionTime('not-a-date'), '');
  });
}
