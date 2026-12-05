import 'dart:math' as math;

/// 以单调时钟和累计有效字节计算最近采样区间的合计速度，不累加重试字节。
class SessionFileDownloadSpeedMeter {
  int _previousBytes = 0;
  Duration _previousTime = Duration.zero;

  void reset(int received, Duration elapsed) {
    _previousBytes = math.max(0, received);
    _previousTime = elapsed;
  }

  double sample(int received, Duration elapsed) {
    final micros = (elapsed - _previousTime).inMicroseconds;
    if (micros <= 0) return 0;
    final current = math.max(_previousBytes, received);
    final speed =
        (current - _previousBytes) * Duration.microsecondsPerSecond / micros;
    _previousBytes = current;
    _previousTime = elapsed;
    return speed;
  }
}
