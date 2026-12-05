import 'dart:async';
import 'dart:collection';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/screens/harmony_install_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/harmony_file_open_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _channel = MethodChannel('rcodex/harmony_file_open');
const _installChannel = MethodChannel('rcodex/harmony_install');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late GlobalKey<NavigatorState> navigator;
  late Queue<Future<String?>> pending;
  late List<String> installCalls;
  late int takes;
  late int releases;
  late int selfUpdateRequestId;

  Widget app({
    bool enabled = true,
    Widget home = const Scaffold(body: Text('home')),
  }) => MaterialApp(
    navigatorKey: navigator,
    builder: (_, child) => HarmonyFileOpenHandler(
      navigatorKey: navigator,
      enabled: enabled,
      child: child!,
    ),
    home: home,
  );

  Future<void> notify(WidgetTester tester) async {
    await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
      _channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('available'),
      ),
      (_) {},
    );
    await tester.pump();
  }

  void addPackage(String name) {
    pending.add(
      Future.value(jsonEncode({'path': '/sandbox/cache/$name', 'name': name})),
    );
  }

  setUp(() {
    navigator = GlobalKey<NavigatorState>();
    pending = Queue<Future<String?>>();
    installCalls = [];
    takes = 0;
    releases = 0;
    selfUpdateRequestId = 0;
    SharedPreferences.setMockInitialValues({});
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(_channel, (call) async {
      if (call.method == 'releasePackage') {
        releases++;
        return null;
      }
      expect(call.method, 'takePendingPackage');
      takes++;
      return pending.isEmpty ? null : pending.removeFirst();
    });
    messenger.setMockMethodCallHandler(_installChannel, (call) async {
      installCalls.add(call.method);
      if (call.method == 'inspect') {
        final args = call.arguments as Map;
        expect(args['extension'], 'hap');
        expect(args['path'], startsWith('/sandbox/cache/'));
        return '{"bundleName":"com.example.test","versionCode":9}';
      }
      if (call.method == 'confirmSelfUpdate') selfUpdateRequestId = 0;
      return jsonEncode({
        'busy': selfUpdateRequestId > 0,
        'port': 45678,
        'connected': true,
        'selfUpdateRequestId': selfUpdateRequestId,
      });
    });
  });

  tearDown(() {
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(_channel, null);
    messenger.setMockMethodCallHandler(_installChannel, null);
  });

  testWidgets('冷启动读取暂存包，打开安装页并预检，确认前不安装', (tester) async {
    addPackage('cold.hap');
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(find.byType(HarmonyInstallScreen), findsOneWidget);
    final screen = tester.widget<HarmonyInstallScreen>(
      find.byType(HarmonyInstallScreen),
    );
    expect(screen.fileName, 'cold.hap');
    expect(screen.file?.path, '/sandbox/cache/cold.hap');
    expect(installCalls, contains('inspect'));
    expect(installCalls, isNot(contains('install')));
    navigator.currentState!.pop();
    await tester.pumpAndSettle();
    expect(releases, 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('后台事件串行取件，重复通知不重复导航，回退后可打开新包', (tester) async {
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    final importing = Completer<String?>();
    pending.add(importing.future);
    await notify(tester);
    final initialTakes = takes;
    await notify(tester);
    await notify(tester);
    expect(takes, initialTakes);
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    importing.complete('{"path":"/sandbox/cache/warm.hap","name":"warm.hap"}');
    await tester.pumpAndSettle();
    expect(find.byType(HarmonyInstallScreen), findsOneWidget);
    expect(find.byType(LinearProgressIndicator), findsNothing);
    navigator.currentState!.pop();
    await tester.pumpAndSettle();
    expect(releases, 1);
    addPackage('second.hap');
    await notify(tester);
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<HarmonyInstallScreen>(find.byType(HarmonyInstallScreen))
          .fileName,
      'second.hap',
    );
    navigator.currentState!.pop();
    await tester.pumpAndSettle();
    expect(releases, 2);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('活动安装页及时显示其他文件忙错误，失败不打开新页面', (tester) async {
    addPackage('active.hap');
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    pending.add(Future.value('{"error":"busy"}'));
    await notify(tester);
    await tester.pumpAndSettle();
    expect(find.text('请先关闭当前外部安装包，再打开其他文件'), findsOneWidget);
    expect(find.byType(HarmonyInstallScreen), findsOneWidget);
    expect(releases, 0);
    navigator.currentState!.pop();
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('导入失败后可以重新打开，退出时迟到文件被回收', (tester) async {
    pending.add(Future.value('{"error":"read_failed"}'));
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(find.text('无法读取安装包，请从文件管理重新打开'), findsOneWidget);
    expect(find.byType(HarmonyInstallScreen), findsNothing);
    final importing = Completer<String?>();
    pending.add(importing.future);
    await notify(tester);
    await tester.pumpWidget(const SizedBox.shrink());
    importing.complete('{"path":"/sandbox/cache/late.hap","name":"late.hap"}');
    await tester.pump();
    expect(releases, 1);
    expect(tester.takeException(), isNull);
  });

  testWidgets('其他平台不注册文件接收或调用原生', (tester) async {
    addPackage('ignored.hap');
    await tester.pumpWidget(app(enabled: false));
    await tester.pumpAndSettle();
    expect(takes, 0);
    expect(installCalls, isEmpty);
    expect(find.text('home'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('外部打开覆盖已有安装页时，自更新确认只显示一次', (tester) async {
    await tester.pumpWidget(app(home: const HarmonyInstallScreen()));
    await tester.pumpAndSettle();
    addPackage('update.hap');
    await notify(tester);
    await tester.pumpAndSettle();
    selfUpdateRequestId = 7;
    await tester.pump(const Duration(seconds: 1));
    // 原生忙状态包含持续进度动画，固定推进弹窗动画即可。
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('即将更新 rCodex'), findsOneWidget);
    await tester.tap(find.text('暂不安装'));
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(
      installCalls.where((method) => method == 'confirmSelfUpdate'),
      hasLength(1),
    );
    navigator.currentState!.pop();
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
