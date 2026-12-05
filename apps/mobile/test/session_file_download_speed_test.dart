import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_speed.dart';

void main() {
  test('速度使用最近区间的聚合字节差，不是启动以来的平均值', () {
    final meter = SessionFileDownloadSpeedMeter();
    expect(
      meter.sample(4 * 1024 * 1024, const Duration(seconds: 1)),
      4 * 1024 * 1024,
    );
    expect(
      meter.sample(5 * 1024 * 1024, const Duration(seconds: 2)),
      1024 * 1024,
    );
    expect(
      meter.sample(8 * 1024 * 1024, const Duration(milliseconds: 3500)),
      2 * 1024 * 1024,
    );
  });

  test('无新增数据速度归零，重试较小计数不产生负速度或重复累计', () {
    final meter = SessionFileDownloadSpeedMeter();
    expect(meter.sample(1000, const Duration(seconds: 1)), 1000);
    expect(meter.sample(1000, const Duration(seconds: 2)), 0);
    expect(meter.sample(800, const Duration(seconds: 3)), 0);
    expect(meter.sample(1500, const Duration(seconds: 4)), 500);
  });

  test('停滞后重建采样基线，恢复速度不被长停顿摊薄', () {
    final meter = SessionFileDownloadSpeedMeter();
    meter.reset(1000, const Duration(seconds: 60));
    expect(meter.sample(3000, const Duration(seconds: 61)), 2000);
  });

  test('无有效时间差不丢弃字节，超大文件也按增量计算', () {
    final meter = SessionFileDownloadSpeedMeter();
    expect(meter.sample(100, Duration.zero), 0);
    expect(meter.sample(100, const Duration(milliseconds: 500)), 200);
    const base = 8 * 1024 * 1024 * 1024;
    meter.reset(base, const Duration(seconds: 10));
    expect(
      meter.sample(base + 1024 * 1024, const Duration(seconds: 11)),
      1024 * 1024,
    );
  });
}
