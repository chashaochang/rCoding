import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/app_usage_report_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'u',
  token: 't',
);

const _snapshot = AppUsageSnapshot(
  version: '1.6.0',
  build: '260',
  platform: 'android',
  osVersion: 'Android 16',
  brand: 'Xiaomi',
  model: '23127PN0CC',
);

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  test('同一天只交付一次，跨天再次上报且安装 ID 保持不变', () async {
    var now = DateTime.utc(2026, 11, 6, 9);
    final sent = <Map<String, String>>[];
    final service = AppUsageReportService(
      loadSnapshot: () async => _snapshot,
      send: (config, payload) async {
        sent.add(payload);
        return true;
      },
      now: () => now,
      random: Random(1),
    );

    await service.reportIfDue(_config);
    await service.reportIfDue(_config);
    expect(sent, hasLength(1));
    expect(sent.first['installId'], matches(RegExp(r'^ai-[a-f0-9]{32}$')));
    expect(sent.first.keys.toSet(), {
      'installId',
      'version',
      'build',
      'platform',
      'osVersion',
      'brand',
      'model',
    });

    now = DateTime.utc(2026, 11, 7, 1);
    await service.reportIfDue(_config);
    expect(sent, hasLength(2));
    expect(sent[1]['installId'], sent[0]['installId']);
  });

  test('失败不记录当天，下次进入时再试', () async {
    var deliver = false;
    var calls = 0;
    final service = AppUsageReportService(
      loadSnapshot: () async => _snapshot,
      send: (config, payload) async {
        calls += 1;
        if (!deliver) throw Exception('offline');
        return true;
      },
      now: () => DateTime.utc(2026, 11, 6),
    );
    await service.reportIfDue(_config);
    deliver = true;
    await service.reportIfDue(_config);
    await service.reportIfDue(_config);
    expect(calls, 2);
  });

  test('关闭开关后不上报，默认开启', () async {
    var calls = 0;
    final service = AppUsageReportService(
      loadSnapshot: () async => _snapshot,
      send: (config, payload) async {
        calls += 1;
        return true;
      },
    );
    expect(await service.loadEnabled(), isTrue);
    await service.saveEnabled(false);
    expect(await service.loadEnabled(), isFalse);
    await service.reportIfDue(_config);
    expect(calls, 0);
  });
}
