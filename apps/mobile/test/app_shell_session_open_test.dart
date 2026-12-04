import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/app_shell.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/services/session_open_request_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/app_motion_switcher.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcoding/session_overlay_shell_test');
  const widgetChannel = MethodChannel('rcoding/widget');

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(widgetChannel, (_) async => true);
  });

  tearDown(() {
    AppToast.dismiss();
    GatewayConnectionPathTracker.instance.reset();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(widgetChannel, null);
  });

  testWidgets('系统悬浮请求先切换空间再把目标会话交给页面', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var sequence = 0;
    final storage = LocalStorageService();
    final repository = GatewayNamespaceRepository(
      localStorageService: storage,
      idFactory: () => 'space-${++sequence}',
    );
    final first = await repository.createInitial(_config('a'));
    final second = await repository.addAndActivate(
      name: '第二空间',
      config: _config('b'),
    );
    await repository.activate(first.id);
    GatewayConnectionPathTracker.instance.reportSuccess(
      original: first.config,
      effective: first.config,
    );

    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'consumePendingOpenRequest');
          return {
            'requestId': 'cold-request',
            'namespaceId': second.id,
            'sessionId': 'session-b',
          };
        });
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          storageService: storage,
          namespaceRepository: repository,
          sessionOpenRequestService: service,
          sessionsBuilder: (namespace, requestedSessionId, requestSequence) {
            return Text(
              '${namespace.id}:$requestedSessionId:$requestSequence',
              textDirection: TextDirection.ltr,
            );
          },
        ),
      ),
    );
    final expected = find.text('${second.id}:session-b:1');
    await _pumpUntilFound(tester, expected);

    expect(expected, findsOneWidget);
    expect(find.byType(AppMotionSwitcher), findsOneWidget);
    expect(
      GatewayConnectionPathTracker.instance.value.kind,
      GatewayConnectionPathKind.unknown,
      reason: '空间切换后不能保留前一个 Gateway 的实际连接路径',
    );
  });

  testWidgets('无效空间请求会清空旧目标且不会在后续重建时重放', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var sequence = 0;
    final storage = LocalStorageService();
    final repository = GatewayNamespaceRepository(
      localStorageService: storage,
      idFactory: () => 'space-${++sequence}',
    );
    final first = await repository.createInitial(_config('a'));
    final second = await repository.addAndActivate(
      name: '第二空间',
      config: _config('b'),
    );
    await repository.activate(first.id);

    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => null);
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          storageService: storage,
          namespaceRepository: repository,
          sessionOpenRequestService: service,
          sessionsBuilder: (namespace, requestedSessionId, requestSequence) {
            return Text(
              '${namespace.id}:$requestedSessionId:$requestSequence',
              textDirection: TextDirection.ltr,
            );
          },
        ),
      ),
    );
    await _pumpUntilFound(tester, find.text('${first.id}:null:0'));

    await service.handlePlatformMethodCall(
      MethodCall('openSession', {
        'requestId': 'valid-request',
        'namespaceId': second.id,
        'sessionId': 'session-b',
      }),
    );
    await _pumpUntilFound(tester, find.text('${second.id}:session-b:1'));
    expect(find.text('${second.id}:session-b:1'), findsOneWidget);

    await service.handlePlatformMethodCall(
      const MethodCall('openSession', {
        'requestId': 'missing-request',
        'namespaceId': 'missing-space',
        'sessionId': 'missing-session',
      }),
    );
    await _pumpUntilFound(tester, find.text('${second.id}:null:2'));

    expect(find.text('${second.id}:null:2'), findsOneWidget);
    expect(find.text('${second.id}:session-b:2'), findsNothing);
    expect(find.byType(AppMotionSwitcher), findsOneWidget);
    AppToast.dismiss();
  });
}

Future<void> _pumpUntilFound(WidgetTester tester, Finder finder) async {
  for (var attempt = 0; attempt < 40; attempt++) {
    await tester.pump(const Duration(milliseconds: 25));
    if (finder.evaluate().isNotEmpty) {
      return;
    }
  }
}

AuthConfig _config(String suffix) {
  return AuthConfig(
    baseUrl: 'https://gateway-$suffix.example.com',
    username: 'user-$suffix',
    token: 'token-$suffix',
  );
}
