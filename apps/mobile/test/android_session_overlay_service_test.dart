import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/android_session_overlay_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcoding/session_overlay');

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('读取并切换 Android 系统悬浮状态', () async {
    final calls = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call.method);
          return {
            'supported': true,
            'permissionGranted': call.method != 'getStatus',
            'enabled': call.method == 'requestEnable',
            'running': call.method == 'requestEnable',
            'message': '状态已更新',
          };
        });

    final service = AndroidSessionOverlayService.instance;
    final initial = await service.getStatus();
    final enabled = await service.requestEnable();
    final disabled = await service.disable();

    expect(calls, ['getStatus', 'requestEnable', 'disable']);
    expect(initial.permissionGranted, isFalse);
    expect(enabled.enabled, isTrue);
    expect(disabled.enabled, isFalse);
  });

  test('缺少原生插件时安全降级为不支持', () async {
    final status = await AndroidSessionOverlayService.instance.getStatus();

    expect(status.supported, isFalse);
    expect(status.enabled, isFalse);
    expect(status.running, isFalse);
  });
}
