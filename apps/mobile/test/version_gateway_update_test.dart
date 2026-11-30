import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/models/gateway_update_status.dart';
import 'package:remote_vibecoding_mobile/models/update_manifest.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_update_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_version_section.dart';

import 'support/gateway_update_test_api.dart';
import 'support/version_upgrade_fixture.dart';

void main() {
  for (final malformed in [
    <String, dynamic>{},
    {
      'latestVersion': '1.5.2',
      'hasUpdate': false,
      'errorMessage': 'unavailable',
    },
  ]) {
    testWidgets('版本缺失或返回检查错误时不能当作最新 $malformed', (tester) async {
      final api = VersionTestApi()
        ..gatewayInfo = GatewayUpdateInfoModel.fromJson(malformed);
      await mountVersionPage(tester, api);
      expect(find.text('请重新检查更新状态'), findsOneWidget);
      expect(find.text('已是最新版本'), findsNothing);
      expect(find.text('更新 Gateway'), findsNothing);
    });
  }

  testWidgets('进入版本页自动检查当前空间，新版入口沿用当前凭据且不写入', (tester) async {
    final api = VersionTestApi();
    await mountVersionPage(tester, api);
    expect(
      api.calls,
      containsAll(['get', 'diagnostics', 'version-diagnostics']),
    );
    expect(api.calls.where((call) => call == 'get'), hasLength(1));
    expect(api.calls.where((call) => call == 'diagnostics'), hasLength(1));
    expect(find.text(versionNamespace.name), findsOneWidget);
    expect(find.text(versionNamespace.config.baseUrl), findsOneWidget);
    expect(find.text('发现新版本'), findsOneWidget);
    await tester.pump(const Duration(seconds: 15));
    expect(api.calls, hasLength(3));

    await tapVersionAction(tester, '更新 Gateway');
    await tester.pumpAndSettle();
    final page = tester.widget<GatewayUpdateScreen>(
      find.byType(GatewayUpdateScreen),
    );
    expect(page.namespace, same(versionNamespace));
    expect(
      api.configs.every((config) => identical(config, versionNamespace.config)),
      isTrue,
    );
    expect(api.calls, isNot(contains('download')));
    expect(api.calls, isNot(contains('restart')));

    api.hasUpdate = false;
    api.value = updateStatus('idle', currentVersion: '1.5.2');
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('更新 Gateway'), findsNothing);
    expect(find.text('已是最新版本'), findsOneWidget);
  });

  for (final supported in [true, false]) {
    for (final current in ['1.5.2', '1.5.3']) {
      testWidgets('同版或本机较新 $current supported=$supported 不提示更新', (
        tester,
      ) async {
        final api = VersionTestApi()
          ..hasUpdate = false
          ..value = updateStatus(
            'idle',
            currentVersion: current,
            supported: supported,
          );
        await mountVersionPage(tester, api);
        expect(find.text('已是最新版本'), findsOneWidget);
        expect(find.text('更新 Gateway'), findsNothing);
        expect(find.text('目标版本'), findsNothing);
        expect(find.text('请在部署设备上更新'), findsNothing);
      });
    }
  }

  testWidgets('源码部署真实新版展示手动升级说明，进入后没有安装按钮', (tester) async {
    final api = VersionTestApi()
      ..value = updateStatus('idle', supported: false);
    await mountVersionPage(tester, api);
    expect(find.text('请在部署设备上更新'), findsOneWidget);
    await tapVersionAction(tester, '更新 Gateway');
    await tester.pumpAndSettle();
    expect(find.text('此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, '下载并安装'), findsNothing);
    expect(api.calls, isNot(contains('download')));
  });

  testWidgets('检查失败不显示最新或更新按钮，可重新检查恢复', (tester) async {
    final api = VersionTestApi()..infoError = Exception('offline');
    await mountVersionPage(tester, api);
    expect(find.text('请重新检查更新状态'), findsOneWidget);
    expect(find.text('已是最新版本'), findsNothing);
    expect(find.text('更新 Gateway'), findsNothing);
    api.infoError = null;
    await tapVersionAction(tester, '重新检查');
    await tester.pumpAndSettle();
    expect(find.text('更新 Gateway'), findsOneWidget);
  });

  testWidgets('状态读取失败可恢复且不把旧版检查结果当最新', (tester) async {
    final api = VersionTestApi()..read = () async => throw Exception('offline');
    await mountVersionPage(tester, api);
    expect(find.text('请重新检查更新状态'), findsOneWidget);
    expect(find.text('已是最新版本'), findsNothing);
    api.read = null;
    await tapVersionAction(tester, '重新检查');
    await tester.pumpAndSettle();
    expect(find.text('更新 Gateway'), findsOneWidget);
  });

  for (final phase in ['ready', 'installing', 'restarting']) {
    testWidgets('已有 $phase 任务不依赖版本源，保留继续入口', (tester) async {
      final api = VersionTestApi()
        ..hasUpdate = false
        ..infoError = Exception('offline')
        ..value = updateStatus(phase);
      await mountVersionPage(tester, api);
      expect(find.text('查看更新状态'), findsOneWidget);
      expect(find.text('已是最新版本'), findsNothing);
      expect(api.calls, isNot(contains('diagnostics')));
      await tester.pump(const Duration(seconds: 15));
      expect(api.calls.where((call) => call == 'get'), hasLength(1));
      expect(api.calls, isNot(contains('restart')));
    });
  }

  testWidgets('App 版本源缓慢或失败时 Gateway 检查及入口独立可用', (tester) async {
    final api = VersionTestApi();
    final manifest = VersionTestManifestApi()
      ..gate = Completer<UpdateManifestModel>();
    await mountVersionPage(tester, api, manifestApi: manifest);
    expect(find.text('正在读取版本信息'), findsOneWidget);
    expect(find.text('更新 Gateway'), findsOneWidget);
    await tapVersionAction(tester, '更新 Gateway');
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byType(GatewayUpdateScreen), findsOneWidget);
    manifest.gate!.completeError(Exception('版本源不可用'));
    await tester.pumpAndSettle();
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('更新 Gateway'), findsOneWidget);
    expect(find.text('版本源不可用'), findsOneWidget);
  });

  testWidgets('完整诊断失败不阻断 Gateway 精简版本检查', (tester) async {
    final api = VersionTestApi()..diagnosticsError = Exception('旧版诊断格式');
    await mountVersionPage(tester, api);
    expect(find.text('无法读取版本信息'), findsOneWidget);
    expect(find.text('更新 Gateway'), findsOneWidget);
    await tapVersionAction(tester, '更新 Gateway');
    await tester.pumpAndSettle();
    expect(find.byType(GatewayUpdateScreen), findsOneWidget);
  });

  testWidgets('检查期间重复刷新共用一个请求，不显示过期更新入口', (tester) async {
    final api = VersionTestApi();
    await mountVersionPage(tester, api);
    final state = tester.state<GatewayVersionSectionState>(
      find.byType(GatewayVersionSection),
    );
    final gate = Completer<GatewayUpdateStatus>();
    api.read = () => gate.future;
    final first = state.refresh();
    await state.refresh();
    await tester.pump();
    expect(api.calls.where((call) => call == 'get'), hasLength(2));
    expect(find.text('更新 Gateway'), findsNothing);
    api.hasUpdate = false;
    gate.complete(updateStatus('idle', currentVersion: '1.5.2'));
    await first;
    await tester.pumpAndSettle();
    expect(find.text('已是最新版本'), findsOneWidget);
  });
}
