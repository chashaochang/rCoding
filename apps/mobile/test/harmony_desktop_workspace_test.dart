import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/app_shell.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_connection_screen.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_console_screen.dart';
import 'package:remote_vibecoding_mobile/screens/harmony_desktop_workspace.dart';
import 'package:remote_vibecoding_mobile/screens/harmony_install_screen.dart';
import 'package:remote_vibecoding_mobile/screens/login_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const widgetChannel = MethodChannel('rcodex/widget');
  const desktopChannel = MethodChannel('rcodex/harmony_desktop');
  const installChannel = MethodChannel('rcodex/harmony_install');
  final toolbarStates = <Map<Object?, Object?>>[];
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    messenger.setMockMethodCallHandler(widgetChannel, (_) async => true);
    messenger.setMockMethodCallHandler(installChannel, (call) async {
      if (call.method == 'state') {
        return '{"phase":"idle","port":0,"connected":false}';
      }
      return '{"phase":"idle"}';
    });
    toolbarStates.clear();
    messenger.setMockMethodCallHandler(desktopChannel, (call) async {
      if (call.method == 'setToolbarState') {
        toolbarStates.add(call.arguments as Map<Object?, Object?>);
      }
      return null;
    });
    // 安装页每秒轮询一次原生状态；返回空闲态避免未注册通道异常。
    messenger.setMockMethodCallHandler(installChannel, (call) async {
      return '{"busy":false,"phase":"idle","port":0}';
    });
  });
  tearDown(() {
    messenger.setMockMethodCallHandler(widgetChannel, null);
    messenger.setMockMethodCallHandler(desktopChannel, null);
    messenger.setMockMethodCallHandler(installChannel, null);
    messenger.setMockMethodCallHandler(SystemChannels.platform, null);
  });

  Future<void> windowAction(String method) async {
    await messenger.handlePlatformMessage(
      desktopChannel.name,
      desktopChannel.codec.encodeMethodCall(MethodCall(method)),
      null,
    );
  }

  testWidgets('电脑窄窗无重复顶栏，原生按钮可刷新并返回工作区', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(400, 700);
    addTearDown(tester.view.reset);
    final repository = GatewayNamespaceRepository();
    final namespace = await repository.createInitial(_config);

    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          harmonyDesktop: true,
          namespaceRepository: repository,
          sessionsBuilder: (_, _, _) => const Text('移动会话'),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('移动会话'), findsNothing);
    final console = tester.widget<GatewayConsoleScreen>(
      find.byType(GatewayConsoleScreen),
    );
    expect(console.config.baseUrl, _config.baseUrl);
    expect(console.config.token, _config.token);
    expect(find.byType(AppBar), findsNothing);
    expect(toolbarStates.last['namespace'], namespace.name);
    expect(toolbarStates.last['toolOpen'], false);
    expect(toolbarStates.last['canGoBack'], false);
    expect(toolbarStates.last['canGoForward'], false);
    expect(toolbarStates.last['appUpdateAvailable'], false);
    expect(toolbarStates.last['userInitials'], 'TE');
    final reload = console.reloadRequests! as ValueNotifier<int>;
    await windowAction('refresh');
    await tester.pumpAndSettle();
    expect(reload.value, 1);

    await windowAction('gateway');
    await tester.pumpAndSettle();
    expect(find.byType(GatewayConnectionScreen), findsOneWidget);
    expect(toolbarStates.last['toolOpen'], true);
    // 工具页打开时安装入口不重复开启。
    await windowAction('install');
    await tester.pumpAndSettle();
    expect(find.byType(HarmonyInstallScreen), findsNothing);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byType(GatewayConsoleScreen), findsOneWidget);
    expect(toolbarStates.last['toolOpen'], false);

    // 标题栏安装打开完整鸿蒙应用安装页，返回后工具状态复位。
    await windowAction('install');
    await tester.pumpAndSettle();
    expect(find.byType(HarmonyInstallScreen), findsOneWidget);
    expect(find.text('鸿蒙应用安装'), findsOneWidget);
    expect(toolbarStates.last['toolOpen'], true);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byType(GatewayConsoleScreen), findsOneWidget);
    expect(toolbarStates.last['toolOpen'], false);
  });

  testWidgets('手机和平板在宽窗口仍使用原会话入口', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(1200, 800);
    addTearDown(tester.view.reset);
    final repository = GatewayNamespaceRepository();
    await repository.createInitial(_config);

    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          namespaceRepository: repository,
          sessionsBuilder: (_, _, _) => const Text('移动会话'),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('移动会话'), findsOneWidget);
    expect(find.byType(HarmonyDesktopWorkspace), findsNothing);
    expect(toolbarStates, isEmpty);
  });

  testWidgets('未登录也能打开完整鸿蒙应用安装页并可返回', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(360, 550);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      const MaterialApp(home: AppShell(harmonyDesktop: true)),
    );
    await tester.pumpAndSettle();

    expect(find.byType(LoginScreen), findsOneWidget);
    expect(find.byType(GatewayConsoleScreen), findsNothing);
    await windowAction('install');
    await tester.pumpAndSettle();
    expect(find.text('鸿蒙应用安装'), findsOneWidget);
    expect(find.byType(HarmonyInstallScreen), findsOneWidget);
    // 窄窗中的表单按需构建，先滚动到按钮再核对完整安装入口。
    await tester.scrollUntilVisible(
      find.widgetWithText(FilledButton, '安装到本机'),
      180,
      scrollable: find
          .descendant(
            of: find.byType(HarmonyInstallScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    expect(find.text('安装到本机'), findsOneWidget);
    expect(find.text('选择安装包'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

const _config = AuthConfig(
  baseUrl: 'https://gateway.example.com',
  username: 'test-user',
  token: 'test-token',
);
