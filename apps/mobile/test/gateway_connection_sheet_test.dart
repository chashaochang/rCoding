import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_connection_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_segmented_control.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('gateway connection mode uses segmented choices', (
    WidgetTester tester,
  ) async {
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: GatewayConnectionSheet(
            config: const AuthConfig(
              baseUrl: 'https://code.example.com',
              lanBaseUrl: 'http://192.168.1.10:8787',
              username: 'admin',
              token: 'token',
            ),
            storageService: LocalStorageService(),
            onConfigChanged: (_) {},
          ),
        ),
      ),
    );

    expect(
      find.byType(SettingsSegmentedControl<GatewayConnectionMode>),
      findsOneWidget,
    );
    expect(find.text('自动'), findsOneWidget);
    expect(find.text('主地址'), findsWidgets);
    expect(find.text('局域网'), findsWidgets);
    expect(find.text('自动优先局域网'), findsOneWidget);
    await tester.tap(find.text('局域网'));
    await tester.pumpAndSettle();
    expect(find.text('只用局域网'), findsOneWidget);
    expect(
      find.byType(DropdownButtonFormField<GatewayConnectionMode>),
      findsNothing,
    );
  });

  testWidgets('修改空间可保存无协议 Relay 主地址', (tester) async {
    SharedPreferences.setMockInitialValues({});
    AuthConfig? saved;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: GatewayConnectionPanel(
              config: const AuthConfig(
                baseUrl: 'https://gateway.example.com',
                username: 'admin',
                token: 'token',
              ),
              storageService: LocalStorageService(),
              onConfigChanged: (_) {},
              onSave: (config) async => saved = config,
              popOnSave: false,
              showHeader: false,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.enterText(
      find.widgetWithText(TextField, '主地址'),
      'relay.rcodex.org/gw-1234567890abcdef',
    );
    await tester.ensureVisible(find.text('保存'));
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();

    expect(saved?.baseUrl, 'https://relay.rcodex.org/gw-1234567890abcdef');
  });
}
