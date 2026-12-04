import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/settings_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const widgetChannel = MethodChannel('rcoding/widget');

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(widgetChannel, (call) async => true);
  });

  tearDown(() {
    GatewayConnectionPathTracker.instance.reset();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(widgetChannel, null);
  });

  testWidgets('移除当前空间后自动切换到剩余空间', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
      clearNamespaceImageCache: (_) async {},
    );
    await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    final second = await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    GatewayNamespace? changed;

    await tester.pumpWidget(
      MaterialApp(
        home: SettingsScreen(
          namespace: second,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (value) => changed = value,
          serviceStatusLabel: '已连接',
          lastRefreshAt: null,
        ),
      ),
    );
    await tester.pump();

    await tester.drag(find.byType(Scrollable), const Offset(0, -900));
    await tester.pump();
    final removeAction = find.text('移除当前空间');
    expect(removeAction, findsOneWidget);
    await tester.tap(removeAction);
    await tester.pump(const Duration(milliseconds: 220));

    expect(find.text('将清除这个空间保存在手机上的登录信息。'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, '移除'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));

    expect(changed?.name, '设备 A');
    expect((await repository.load()).active?.name, '设备 A');
  });

  testWidgets('在网关连接页删除最后一个空间后向 App 外壳传递空状态', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-a',
      clearNamespaceImageCache: (_) async {},
    );
    final namespace = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    var callbackCalled = false;
    GatewayNamespace? changed = namespace;

    await tester.pumpWidget(
      MaterialApp(
        home: SettingsScreen(
          namespace: namespace,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (value) {
            callbackCalled = true;
            changed = value;
          },
          serviceStatusLabel: '已连接',
          lastRefreshAt: null,
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('网关连接'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('设备 A').first);
    await tester.pump();
    await tester.ensureVisible(find.text('删除空间'));
    await tester.pump();
    await tester.tap(find.text('删除空间'));
    await tester.pump(const Duration(milliseconds: 220));
    await tester.tap(find.widgetWithText(FilledButton, '删除'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));

    expect(callbackCalled, isTrue);
    expect(changed, isNull);
    expect((await repository.load()).namespaces, isEmpty);
  });

  testWidgets('设置页展示当前实际中继路径', (tester) async {
    SharedPreferences.setMockInitialValues({});
    const config = AuthConfig(
      baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
      lanBaseUrl: 'http://192.168.1.10:8787',
      username: 'alice',
      token: 'token',
      connectionMode: GatewayConnectionMode.autoLan,
    );
    const namespace = GatewayNamespace(
      id: 'space-relay',
      name: '远程 Gateway',
      config: config,
    );
    GatewayConnectionPathTracker.instance.reportSuccess(
      original: config,
      effective: config,
    );

    await tester.pumpWidget(
      MaterialApp(
        home: SettingsScreen(
          namespace: namespace,
          namespaceRepository: GatewayNamespaceRepository(),
          storageService: LocalStorageService(),
          onNamespaceChanged: (_) {},
          serviceStatusLabel: '已连接',
          lastRefreshAt: null,
        ),
      ),
    );
    await tester.pump();

    expect(find.textContaining('已连接 · 中继连接'), findsOneWidget);
    expect(find.textContaining('自动优先局域网 · 已配置局域网 · 中继连接'), findsWidgets);
  });
}

AuthConfig _config(String baseUrl, String token) {
  return AuthConfig(baseUrl: baseUrl, username: 'alice', token: token);
}
