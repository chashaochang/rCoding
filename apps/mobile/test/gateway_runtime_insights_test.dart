import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_runtime_insights.dart';

void main() {
  test('缺少指标不能伪造零值，磁盘列表有界', () {
    final empty = GatewayRuntimeInsights.fromJson({});
    expect(empty.cpuUsagePercent, isNull);
    expect(empty.processRssBytes, isNull);
    final data = GatewayRuntimeInsights.fromJson({
      'cpu': {'usagePercent': 12.5},
      'memory': {
        'usedPercent': 40,
        'process': {'rssBytes': 1024},
      },
      'runtime': {'processUptimeSeconds': 123},
      'disks': List.generate(
        100,
        (i) => {
          'label': 'disk$i',
          'available': true,
          'freeBytes': 1024,
          'totalBytes': 2048,
        },
      ),
    });
    expect(data.disks.length, 32);
    expect(data.cpuUsagePercent, 12.5);
    expect(data.processRssBytes, 1024);
    expect(GatewayClientStats.fromJson({}).appClients, isNull);
    expect(
      GatewayClientStats.fromJson({
        'totalClients': 2,
        'totalConnections': 4,
        'byType': {'app': 1, 'console': 1},
      }).totalClients,
      2,
    );
  });
}
