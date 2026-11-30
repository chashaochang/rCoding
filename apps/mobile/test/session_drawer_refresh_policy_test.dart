import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_drawer_refresh_policy.dart';

void main() {
  final base = DateTime.utc(2026, 8, 27, 3);

  test('首次打开侧栏允许刷新', () {
    expect(shouldRefreshSessionDrawer(lastRefreshAt: null, now: base), isTrue);
  });

  test('三秒内重复打开侧栏不刷新', () {
    expect(
      shouldRefreshSessionDrawer(
        lastRefreshAt: base,
        now: base.add(const Duration(milliseconds: 2999)),
      ),
      isFalse,
    );
  });

  test('达到三秒后再次打开侧栏允许刷新', () {
    expect(
      shouldRefreshSessionDrawer(
        lastRefreshAt: base,
        now: base.add(const Duration(seconds: 3)),
      ),
      isTrue,
    );
  });

  test('设备时间回拨时允许刷新并重建节流基线', () {
    expect(
      shouldRefreshSessionDrawer(
        lastRefreshAt: base,
        now: base.subtract(const Duration(seconds: 1)),
      ),
      isTrue,
    );
  });
}
