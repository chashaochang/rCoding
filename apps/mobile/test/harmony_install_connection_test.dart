import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/screens/harmony_install_screen.dart';
import 'package:remote_vibecoding_mobile/services/harmony_install_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _portKey = 'harmony_install_wireless_debug_port_v1';

void _backgroundAndResume() {
  for (final state in [
    AppLifecycleState.inactive,
    AppLifecycleState.hidden,
    AppLifecycleState.paused,
    AppLifecycleState.hidden,
    AppLifecycleState.inactive,
    AppLifecycleState.resumed,
  ]) {
    WidgetsBinding.instance.handleAppLifecycleStateChanged(state);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    WidgetsBinding.instance.handleAppLifecycleStateChanged(
      AppLifecycleState.resumed,
    );
  });

  test('自动连接和安装传当前端口；非法端口和失效确认不调用原生', () async {
    final calls = <Map<String, Object?>>[];
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        calls.add({'method': method, ...args});
        return '{}';
      },
    );
    for (final port in [0, 1023, 65536]) {
      await expectLater(service.ensureConnected(port), throwsFormatException);
      await expectLater(
        service.install(
          File('/sandbox/a.hap'),
          'a.hap',
          resign: false,
          port: port,
        ),
        throwsFormatException,
      );
    }
    await expectLater(
      service.confirmSelfUpdate(0, confirmed: true),
      throwsFormatException,
    );
    expect(calls, isEmpty);
    await service.ensureConnected(45678);
    await service.install(
      File('/sandbox/a.hap'),
      'a.hap',
      resign: false,
      port: 56789,
    );
    await service.confirmSelfUpdate(7, confirmed: false);
    expect(calls[0], {'method': 'ensureConnected', 'port': 45678});
    expect(calls[1]['port'], 56789);
    expect(calls[2], {
      'method': 'confirmSelfUpdate',
      'requestId': 7,
      'confirmed': false,
    });
  });

  testWidgets('进入安装页自动连接保存端口，失败不随轮询重试，回前台单次重试', (tester) async {
    SharedPreferences.setMockInitialValues({_portKey: 45678});
    final ports = <int>[];
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'ensureConnected') {
          ports.add(args['port']! as int);
          throw PlatformException(code: 'failed', message: '连接失败');
        }
        return '{"port":12345,"busy":false}';
      },
    );
    await tester.pumpWidget(
      MaterialApp(home: HarmonyInstallScreen(service: service)),
    );
    await tester.pumpAndSettle();
    expect(ports, [45678]);
    await tester.pump(const Duration(seconds: 8));
    await tester.pumpAndSettle();
    expect(ports, [45678]);
    _backgroundAndResume();
    await tester.pumpAndSettle();
    expect(ports, [45678, 45678]);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('连接等待授权时前台恢复和轮询不会追加连接', (tester) async {
    final pending = Completer<Object?>();
    var connections = 0;
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'ensureConnected') {
          connections++;
          return pending.future;
        }
        return '{"port":45678,"busy":false}';
      },
    );
    await tester.pumpWidget(
      MaterialApp(home: HarmonyInstallScreen(service: service)),
    );
    await tester.pump();
    expect(connections, 1);
    _backgroundAndResume();
    await tester.pump(const Duration(seconds: 3));
    expect(connections, 1);
    pending.complete('{}');
    await tester.pumpAndSettle();
    expect(connections, 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('本机调试失败时不重复显示原生操作错误', (tester) async {
    await tester.binding.setSurfaceSize(const Size(800, 1100));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    const message = '无线调试未能读取本机设备标识，请重新连接';
    var failed = false;
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'ensureConnected') {
          failed = true;
          throw PlatformException(code: 'failed', message: message);
        }
        return jsonEncode({
          'port': 45678,
          'connected': false,
          'phase': failed ? 'failed' : 'idle',
          'message': failed ? message : '',
        });
      },
    );
    await tester.pumpWidget(
      MaterialApp(home: HarmonyInstallScreen(service: service)),
    );
    await tester.pumpAndSettle();
    expect(find.text(message), findsOneWidget);
    expect(find.text('连接本机'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('原生繁忙时延后检查传入文件，再自动连接，不丢安装包', (tester) async {
    var busy = true;
    final operations = <String>[];
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method != 'state') operations.add(method);
        if (method == 'inspect') {
          return '{"bundleName":"com.example.app","versionCode":1}';
        }
        return jsonEncode({'port': 45678, 'busy': busy});
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        home: HarmonyInstallScreen(
          service: service,
          file: File('/sandbox/a.hap'),
          fileName: 'a.hap',
        ),
      ),
    );
    await tester.pump();
    expect(operations, isEmpty);
    busy = false;
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(operations, ['inspect', 'ensureConnected']);
    expect(find.text('com.example.app · 1'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('状态读取失败或无效端口时不连接，离开后不迟到连接', (tester) async {
    var fail = true;
    var connections = 0;
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'ensureConnected') connections++;
        if (fail) throw PlatformException(code: 'unavailable');
        return '{"port":0}';
      },
    );
    await tester.pumpWidget(
      MaterialApp(home: HarmonyInstallScreen(service: service)),
    );
    await tester.pumpAndSettle();
    expect(connections, 0);
    fail = false;
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(connections, 0);
    await tester.enterText(find.byType(TextField), '123');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(connections, 0);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 3));
    expect(connections, 0);
  });

  testWidgets('输入新端口后键盘提交可连接，安装传新端口，确认弹窗不抢连', (tester) async {
    final ports = <int>[];
    Map<String, Object?>? installed;
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'ensureConnected') ports.add(args['port']! as int);
        if (method == 'install') installed = args;
        if (method == 'inspect') {
          return '{"bundleName":"com.example.app","versionCode":1}';
        }
        return '{"port":45678,"account":"账号","busy":false}';
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        home: HarmonyInstallScreen(
          service: service,
          file: File('/sandbox/a.hap'),
          fileName: 'a.hap',
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '56789');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(ports, [45678, 56789]);
    final install = find.widgetWithText(FilledButton, '安装到本机');
    await tester.scrollUntilVisible(
      install,
      160,
      scrollable: find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.tap(install);
    await tester.pumpAndSettle();
    _backgroundAndResume();
    await tester.pumpAndSettle();
    expect(ports, [45678, 56789]);
    await tester.tap(find.widgetWithText(FilledButton, '确认安装'));
    await tester.pumpAndSettle();
    expect(installed?['port'], 56789);
    expect(installed?['confirmed'], true);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  for (final decision in [true, false]) {
    testWidgets('自身更新签名完成后显示关闭提示，明确${decision ? '继续' : '取消'}才回传决定', (
      tester,
    ) async {
      var pending = true;
      final decisions = <Map<String, Object?>>[];
      final service = HarmonyInstallService(
        invoke: (method, args) async {
          if (method == 'confirmSelfUpdate') {
            decisions.add(args);
            pending = false;
          }
          return jsonEncode({
            'busy': pending,
            'phase': pending ? 'awaitingSelfUpdate' : 'idle',
            'selfUpdateRequestId': pending ? 7 : 0,
          });
        },
      );
      await tester.pumpWidget(
        MaterialApp(home: HarmonyInstallScreen(service: service)),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('即将更新 rCodex'), findsOneWidget);
      expect(find.textContaining('本应用将关闭'), findsOneWidget);
      expect(decisions, isEmpty);
      await tester.pump(const Duration(seconds: 2));
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(decisions, isEmpty);
      await tester.tap(find.text(decision ? '继续安装' : '暂不安装'));
      await tester.pumpAndSettle();
      expect(decisions, [
        {'requestId': 7, 'confirmed': decision},
      ]);
      expect(find.byType(AlertDialog), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }

  testWidgets('自身更新原生超时后关闭提示，不能把迟到操作当成确认', (tester) async {
    var pending = true;
    var decisions = 0;
    final service = HarmonyInstallService(
      invoke: (method, args) async {
        if (method == 'confirmSelfUpdate') decisions++;
        return jsonEncode({
          'busy': pending,
          'phase': pending ? 'awaitingSelfUpdate' : 'cancelled',
          'selfUpdateRequestId': pending ? 7 : 0,
        });
      },
    );
    await tester.pumpWidget(
      MaterialApp(home: HarmonyInstallScreen(service: service)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byType(AlertDialog), findsOneWidget);
    pending = false;
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    expect(decisions, 0);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
