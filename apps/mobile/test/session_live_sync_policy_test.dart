import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_live_sync_policy.dart';

void main() {
  test('WebSocket 断线后的 HTTP 兜底按五十十五秒退避', () {
    expect(sessionHttpFallbackDelay(0), const Duration(seconds: 5));
    expect(sessionHttpFallbackDelay(1), const Duration(seconds: 10));
    expect(sessionHttpFallbackDelay(2), const Duration(seconds: 15));
    expect(sessionHttpFallbackDelay(20), const Duration(seconds: 15));
  });
}
