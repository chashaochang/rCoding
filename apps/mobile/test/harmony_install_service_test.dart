import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:remote_vibecoding_mobile/screens/harmony_install_screen.dart';
import 'package:remote_vibecoding_mobile/services/harmony_install_service.dart';
import 'package:remote_vibecoding_mobile/widgets/harmony_debug_certificate_dialog.dart';

void main() {
  test('只识别鸿蒙安装包扩展名', () {
    expect(HarmonyInstallService.packageExtension('sample.HAP'), 'hap');
    expect(HarmonyInstallService.packageExtension('sample.app'), 'app');
    expect(HarmonyInstallService.packageExtension('sample.apk'), isNull);
    expect(HarmonyInstallService.packageExtension('sample.hap.exe'), isNull);
  });
  test('只通过通道传递文件路径和明确安装确认，不传大包字节', () async {
    final calls = <Map<String, Object?>>[];
    final service = HarmonyInstallService(
      invoke: (method, arguments) async {
        calls.add({'method': method, ...arguments});
        return '{"phase":"success"}';
      },
    );
    await service.install(File('/sandbox/file.hap'), 'test.HAP', resign: true);
    expect(calls.single, {
      'method': 'install',
      'path': '/sandbox/file.hap',
      'extension': 'hap',
      'resign': true,
      'confirmed': true,
    });
  });
  test('无效安装包在调用原生层前拒绝', () {
    final service = HarmonyInstallService(
      invoke: (_, _) async => throw StateError('不应调用'),
    );
    expect(
      () => service.inspect(File('/sandbox/a.apk'), 'a.apk'),
      throwsArgumentError,
    );
  });
  test('原生无效响应不会当成成功', () async {
    final service = HarmonyInstallService(invoke: (_, _) async => true);
    await expectLater(service.call('state'), throwsFormatException);
  });

  test('调试证书保留完整编号，选择和自动模式通过明确 ID 调用', () async {
    final selected = <String>[];
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'selectCertificate') {
          selected.add(args['id']! as String);
          return '{}';
        }
        return jsonEncode({
          'certificates': [
            {
              'id': '9999999999999999999',
              'name': '测试证书',
              'expireTime': 1893456000000,
              'expired': false,
            },
          ],
        });
      },
    );
    final certificates = await service.listCertificates();
    expect(certificates.single.id, '9999999999999999999');
    await service.selectCertificate(certificates.single.id);
    await service.selectCertificate('');
    expect(selected, ['9999999999999999999', '']);
    await expectLater(
      service.selectCertificate('invalid/id'),
      throwsFormatException,
    );
  });

  test('删除调试证书只传递完整 ID，非法 ID 在原生调用前拒绝', () async {
    final deleted = <String>[];
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'deleteCertificate') {
          deleted.add(args['id']! as String);
        }
        return '{}';
      },
    );
    await service.deleteCertificate('9999999999999999999');
    expect(deleted, ['9999999999999999999']);
    await expectLater(
      service.deleteCertificate('invalid/id'),
      throwsFormatException,
    );
    await expectLater(
      service.deleteCertificate('a' * 33),
      throwsFormatException,
    );
    expect(deleted, ['9999999999999999999']);
  });

  test('过大/无效列表不显示为可用证书', () async {
    for (final rows in [
      true,
      [
        {'id': 9000000000000000000},
      ],
      List.filled(101, {}),
    ]) {
      final service = HarmonyInstallService(
        invoke: (_, _) async => jsonEncode({'certificates': rows}),
      );
      await expectLater(service.listCertificates(), throwsFormatException);
    }
  });

  testWidgets('退出安装页后仍保留最近输入的无线调试端口', (tester) async {
    SharedPreferences.setMockInitialValues({
      'harmony_install_wireless_debug_port_v1': 44603,
    });
    final service = HarmonyInstallService(
      invoke: (method, args) async =>
          '{"phase":"idle","port":0,"connected":false}',
    );
    await tester.pumpWidget(
      MaterialApp(home: HarmonyInstallScreen(service: service)),
    );
    await tester.pumpAndSettle();
    final field = tester.widget<TextField>(find.byType(TextField).first);
    expect(field.controller?.text, '44603');
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('安装必须先确认，等待期间锁定操作，完成后显示结果', (tester) async {
    final calls = <String>[];
    final installation = Completer<Object?>();
    var phase = 'idle';
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        calls.add(method);
        if (method == 'inspect') {
          return '{"bundleName":"com.example.app","versionCode":12}';
        }
        if (method == 'install') {
          phase = 'installing';
          expect(args['confirmed'], isTrue);
          return installation.future;
        }
        return jsonEncode({
          'account': '测试账号',
          'accountId': '123456',
          'port': 23456,
          'busy': phase == 'installing',
          'phase': phase,
        });
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        home: HarmonyInstallScreen(
          file: File('/sandbox/test.hap'),
          fileName: 'test.hap',
          service: service,
        ),
      ),
    );
    await tester.pumpAndSettle();
    final install = find.widgetWithText(FilledButton, '安装到本机');
    await tester.scrollUntilVisible(
      install,
      180,
      scrollable: find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.tap(install);
    await tester.pumpAndSettle();
    expect(calls.where((method) => method == 'install'), isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, '确认安装'));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(calls.where((method) => method == 'install'), hasLength(1));
    expect(tester.widget<FilledButton>(install).onPressed, isNull);
    expect(find.text('取消操作'), findsNothing);
    phase = 'success';
    installation.complete('{"phase":"success"}');
    await tester.pumpAndSettle();
    expect(find.text('安装完成'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('取消确认不会调用原生安装', (tester) async {
    var installs = 0;
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'inspect') {
          return '{"bundleName":"com.example.app","versionCode":12}';
        }
        if (method == 'install') installs++;
        return '{"account":"测试账号","port":23456,"phase":"idle"}';
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        home: HarmonyInstallScreen(
          file: File('/sandbox/test.app'),
          fileName: 'test.app',
          service: service,
        ),
      ),
    );
    await tester.pumpAndSettle();
    final install = find.widgetWithText(FilledButton, '安装到本机');
    await tester.scrollUntilVisible(
      install,
      180,
      scrollable: find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.tap(install);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(TextButton, '取消'));
    await tester.pumpAndSettle();
    expect(installs, 0);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('未授权不能选择证书，页面不再声称仅本次运行保存授权', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final service = HarmonyInstallService(invoke: (_, _) async => '{}');
    await tester.pumpWidget(
      MaterialApp(home: HarmonyInstallScreen(service: service)),
    );
    await tester.pumpAndSettle();
    final button = find.widgetWithText(OutlinedButton, '选择调试证书');
    await tester.ensureVisible(button);
    expect(tester.widget<OutlinedButton>(button).onPressed, isNull);
    expect(find.textContaining('仅在本次应用运行期间'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('证书弹窗展示名称/完整ID/到期和当前项；失败可重试，刷新不改变当前选择', (tester) async {
    final selected = <String>[];
    var lists = 0;
    var failSelection = true;
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'listCertificates') {
          lists++;
          return jsonEncode({
            'certificates': [
              {
                'id': 'current',
                'name': '当前证书',
                'expireTime': 1893456000000,
                'expired': false,
              },
              {
                'id': '9999999999999999999',
                'name': '另一证书',
                'expireTime': 1893456000000,
                'expired': false,
              },
              {
                'id': 'expired',
                'name': '已过期证书',
                'expireTime': 1,
                'expired': true,
              },
            ],
          });
        }
        selected.add(args['id']! as String);
        if (failSelection) {
          throw PlatformException(code: 'failed', message: '证书与本机私钥不匹配');
        }
        return '{}';
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => showDialog<bool>(
              context: context,
              builder: (_) => HarmonyDebugCertificateDialog(
                service: service,
                selectedId: 'current',
              ),
            ),
            child: const Text('打开'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(find.text('AGC 调试证书'), findsOneWidget);
    expect(find.text('ID：9999999999999999999'), findsOneWidget);
    expect(find.text('到期时间：2030-01-01'), findsWidgets);
    expect(find.text('在使用'), findsOneWidget);
    final use = find.byKey(
      const ValueKey('debug-certificate-use-9999999999999999999'),
    );
    await tester.ensureVisible(use);
    await tester.pumpAndSettle();
    await tester.tap(use);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('证书与本机私钥不匹配'));
    expect(find.text('证书与本机私钥不匹配'), findsOneWidget);
    expect(find.text('在使用'), findsOneWidget);
    await tester.tap(find.text('刷新列表'));
    await tester.pumpAndSettle();
    expect(lists, 2);
    expect(selected, ['9999999999999999999']);
    failSelection = false;
    final automatic = find.widgetWithText(OutlinedButton, '使用自动匹配/申请');
    await tester.drag(find.byType(CustomScrollView), const Offset(0, 500));
    await tester.pumpAndSettle();
    await tester.tap(automatic);
    await tester.pumpAndSettle();
    expect(selected.last, '');
    expect(find.byType(AlertDialog), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('空证书列表仍可刷新；选择期间禁止重复请求和关闭', (tester) async {
    var lists = 0;
    final selection = Completer<Object?>();
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'listCertificates') {
          lists++;
          return '{"certificates":[]}';
        }
        return selection.future;
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => showDialog<bool>(
              context: context,
              builder: (_) => HarmonyDebugCertificateDialog(
                service: service,
                selectedId: 'old',
              ),
            ),
            child: const Text('打开'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(find.text('暂无调试证书'), findsOneWidget);
    await tester.tap(find.text('刷新列表'));
    await tester.pumpAndSettle();
    expect(lists, 2);
    await tester.tap(find.text('使用自动匹配/申请'));
    await tester.pump();
    expect(
      tester
          .widget<TextButton>(find.widgetWithText(TextButton, '关闭'))
          .onPressed,
      isNull,
    );
    expect(
      tester
          .widget<TextButton>(find.widgetWithText(TextButton, '刷新列表'))
          .onPressed,
      isNull,
    );
    selection.complete('{}');
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('证书列表可二次确认删除，删除当前项后切回自动模式', (tester) async {
    final deleted = <String>[];
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'listCertificates') {
          return jsonEncode({
            'certificates': [
              {
                'id': 'current',
                'name': '当前证书',
                'expireTime': 1893456000000,
                'expired': false,
              },
              {
                'id': 'other',
                'name': '另一证书',
                'expireTime': 1893456000000,
                'expired': false,
              },
            ],
          });
        }
        if (method == 'deleteCertificate') {
          deleted.add(args['id']! as String);
        }
        return '{}';
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => showDialog<bool>(
              context: context,
              builder: (_) => HarmonyDebugCertificateDialog(
                service: service,
                selectedId: 'current',
              ),
            ),
            child: const Text('打开'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    final delete = find.byKey(
      const ValueKey('debug-certificate-delete-current'),
    );
    await tester.ensureVisible(delete);
    await tester.tap(delete);
    await tester.pumpAndSettle();
    expect(find.text('删除调试证书？'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, '删除证书'));
    await tester.pumpAndSettle();
    expect(deleted, ['current']);
    expect(find.text('当前证书'), findsNothing);
    expect(find.text('调试证书已删除'), findsOneWidget);
    expect(find.text('自动匹配/申请（在使用）'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('小屏大字体下长错误与证书列表仍可滚动操作', (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var lists = 0;
    final service = HarmonyInstallService(
      invoke: (_, _) async {
        lists++;
        if (lists == 1) {
          throw PlatformException(
            code: 'failed',
            message: '下载服务未通过安全校验（${List.filled(120, 'a').join()}.invalid）',
          );
        }
        return jsonEncode({
          'certificates': [
            {
              'id': '9999999999999999999',
              'name': '测试调试证书',
              'expireTime': 1893456000000,
              'expired': false,
            },
          ],
        });
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.4)),
          child: child!,
        ),
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => showDialog<bool>(
              context: context,
              builder: (_) => HarmonyDebugCertificateDialog(
                service: service,
                selectedId: '',
              ),
            ),
            child: const Text('打开'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('刷新列表'));
    await tester.pumpAndSettle();
    final use = find.widgetWithText(TextButton, '使用');
    await tester.scrollUntilVisible(
      use,
      100,
      scrollable: find.byType(Scrollable),
    );
    expect(tester.takeException(), isNull);
    expect(tester.widget<TextButton>(use).onPressed, isNotNull);
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
  });
}
