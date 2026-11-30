import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_update_status.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/gateway_update_controller.dart';
import 'support/gateway_update_test_api.dart';

void main() {
  test('旧协议与未知字段兼容，不能把安装版本当作运行版本', () {
    final status = GatewayUpdateStatus.fromJson({
      'phase': 'ready',
      'currentVersion': '1.5.1',
      'targetVersion': '1.5.2',
      'installedVersion': '1.5.2',
      'extra': true,
    });
    expect(status.supported, isTrue);
    expect(status.canRestart, isTrue);
    expect(status.currentVersion, '1.5.1');
    expect(status.effectiveStage, 'ready');
    expect(
      () => GatewayUpdateStatus.fromJson({'phase': 'success'}),
      throwsFormatException,
    );
  });

  test('安装完成后等待手动重启，读到目标运行版本才成功', () async {
    final api = UpdateTestApi();
    final controller = GatewayUpdateController(config: updateConfig, api: api);
    addTearDown(controller.dispose);
    await controller.refresh();
    expect(api.calls, ['get', 'diagnostics']);
    await controller.install();
    api.value = updateStatus('ready');
    await controller.refresh(metadata: false);
    expect(controller.canRestart, isTrue);
    expect(controller.completed, isFalse);
    expect(api.calls.where((call) => call == 'restart'), isEmpty);
    await controller.restart();
    api.value = updateStatus('idle');
    await controller.refresh(metadata: false);
    expect(controller.completed, isFalse);
    api.value = updateStatus('idle', currentVersion: '1.5.2');
    await controller.refresh(metadata: false);
    expect(controller.completed, isTrue);
    expect(controller.working, isFalse);
    expect(
      api.configs.every((config) => identical(config, updateConfig)),
      isTrue,
    );
  });

  test('安装超时后只回查，不重发写请求', () async {
    final api = UpdateTestApi()
      ..download = () async => throw TimeoutException('lost');
    final controller = GatewayUpdateController(config: updateConfig, api: api);
    addTearDown(controller.dispose);
    await controller.refresh();
    expect(controller.canInstall, isTrue, reason: controller.errorMessage);
    await controller.install();
    await controller.install();
    expect(controller.stage, 'confirming');
    api.value = updateStatus('ready');
    await controller.refresh(metadata: false);
    expect(controller.canRestart, isTrue);
    expect(api.calls.where((call) => call == 'download').length, 1);
  });

  test('重启断线响应丢失时只回查且超时结束轮询', () async {
    var now = DateTime(2026, 10, 19);
    final api = UpdateTestApi()
      ..value = updateStatus('ready')
      ..restart = () async => throw TimeoutException('lost');
    final controller = GatewayUpdateController(
      config: updateConfig,
      api: api,
      now: () => now,
    );
    addTearDown(controller.dispose);
    await controller.refresh();
    await controller.restart();
    await controller.restart();
    expect(controller.reconnecting, isTrue);
    api.read = () async => throw TimeoutException('offline');
    await controller.refresh(metadata: false, manual: false);
    expect(controller.errorMessage, isNull);
    now = now.add(const Duration(minutes: 3));
    await controller.refresh(metadata: false, manual: false);
    expect(controller.reconnecting, isFalse);
    expect(controller.errorMessage, contains('尚未确认新版本'));
    expect(controller.canRestart, isFalse);
    expect(api.calls.where((call) => call == 'restart').length, 1);
    api.read = null;
    api.value = updateStatus('idle', currentVersion: '1.5.2');
    await controller.refresh();
    expect(controller.completed, isTrue);
  });

  test('409 回查共享安装，重启失败保留重试按钮', () async {
    final api = UpdateTestApi();
    api.download = () async {
      api.value = updateStatus('installing');
      throw const GatewayApiException(
        statusCode: 409,
        message: 'Gateway 更新状态已变化，请重新检查。',
      );
    };
    final controller = GatewayUpdateController(config: updateConfig, api: api);
    addTearDown(controller.dispose);
    await controller.refresh();
    expect(controller.canInstall, isTrue, reason: controller.errorMessage);
    await controller.install();
    expect(controller.status?.installing, isTrue);
    api.value = updateStatus('failed', errorCode: 'restart_failed');
    await controller.refresh(metadata: false);
    expect(controller.canRestart, isTrue);
    expect(controller.canInstall, isFalse);
  });

  test('404、401和不支持的部署不会提供更新操作', () async {
    for (final code in [401, 404]) {
      final api = UpdateTestApi()
        ..read = () async =>
            throw GatewayApiException(statusCode: code, message: 'safe');
      final controller = GatewayUpdateController(
        config: updateConfig,
        api: api,
      );
      await controller.refresh();
      expect(controller.unavailable, isTrue);
      expect(controller.canInstall, isFalse);
      controller.dispose();
    }
    final api = UpdateTestApi()..value = updateStatus('idle', supported: false);
    final controller = GatewayUpdateController(config: updateConfig, api: api);
    await controller.refresh();
    await controller.install();
    expect(api.calls, ['get', 'diagnostics']);
    controller.dispose();
  });

  testWidgets('源码部署读取版本但不安装或启动空闲轮询', (tester) async {
    final api = UpdateTestApi()
      ..value = updateStatus('idle', currentVersion: '1.5.2', supported: false)
      ..hasUpdate = false;
    final controller = GatewayUpdateController(config: updateConfig, api: api);
    addTearDown(controller.dispose);
    await controller.refresh();
    expect(controller.manifest?.hasUpdate, isFalse);
    expect(controller.errorMessage, isNull);
    expect(controller.canInstall, isFalse);
    expect(controller.canRestart, isFalse);
    await controller.install();
    await controller.restart();
    await tester.pump(const Duration(minutes: 1));
    expect(api.calls, ['get', 'diagnostics']);
  });

  testWidgets('顺序轮询不重叠，后台停止，恢复后回查，关闭忽略迟到响应', (tester) async {
    final api = UpdateTestApi()..value = updateStatus('installing');
    final controller = GatewayUpdateController(config: updateConfig, api: api);
    await controller.refresh();
    final pending = Completer<GatewayUpdateStatus>();
    api.read = () => pending.future;
    await tester.pump(const Duration(seconds: 2));
    expect(api.calls.length, 2);
    await tester.pump(const Duration(seconds: 10));
    expect(api.calls.length, 2);
    controller.setActive(false);
    pending.complete(updateStatus('installing'));
    await tester.pump();
    await tester.pump(const Duration(seconds: 10));
    expect(api.calls.length, 2);
    api.read = null;
    controller.setActive(true);
    await tester.pump();
    expect(api.calls.length, 3);
    final late = Completer<GatewayUpdateStatus>();
    api.read = () => late.future;
    await tester.pump(const Duration(seconds: 2));
    controller.dispose();
    late.complete(updateStatus('ready'));
    await tester.pump(const Duration(seconds: 10));
    expect(controller.status?.phase, 'installing');
    expect(tester.takeException(), isNull);
  });

  testWidgets('网络连续失败停止安装轮询，手动检查后恢复', (tester) async {
    final api = UpdateTestApi()..value = updateStatus('installing');
    final controller = GatewayUpdateController(config: updateConfig, api: api);
    await controller.refresh();
    api.read = () async => throw TimeoutException('offline');
    for (var i = 0; i < 3; i++) {
      await tester.pump(const Duration(seconds: 2));
    }
    expect(controller.errorMessage, contains('无法读取'));
    final calls = api.calls.length;
    await tester.pump(const Duration(seconds: 10));
    expect(api.calls.length, calls);
    api.read = null;
    api.value = updateStatus('ready');
    await controller.refresh();
    expect(controller.canRestart, isTrue);
    controller.dispose();
  });
}
