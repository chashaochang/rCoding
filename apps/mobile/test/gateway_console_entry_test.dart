import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/settings_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';

void main() {
  testWidgets('设置页提供 Gateway Web 管理台入口', (tester) async {
    const namespace = GatewayNamespace(
      id: 'gateway-console-space',
      name: '家庭 Gateway',
      config: AuthConfig(
        baseUrl: 'http://192.0.2.142:8787',
        username: 'alice',
        token: 'app-token',
      ),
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

    expect(find.text('Gateway Web 管理台'), findsOneWidget);
    expect(find.text('在 App 内打开 Gateway 网页'), findsOneWidget);
    expect(find.byIcon(Icons.language_rounded), findsOneWidget);

    await tester.tap(find.text('Gateway Web 管理台'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.widgetWithText(AppBar, 'Gateway Web 管理台'), findsOneWidget);
  });
}
