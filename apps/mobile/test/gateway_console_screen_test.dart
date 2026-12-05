import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_console_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';

void main() {
  test('Gateway Web 管理台文案提供英文翻译', () {
    const locale = Locale('en');

    expect(AppText.translate('Gateway Web 管理台', locale), 'Gateway Web Console');
    expect(
      AppText.translate('在 App 内打开 Gateway 网页', locale),
      'Open the Gateway webpage in the app',
    );
    expect(
      AppText.translate('正在打开 Gateway Web 管理台', locale),
      'Opening Gateway Web Console',
    );
    expect(
      AppText.translate('Gateway Web 管理台加载失败', locale),
      'Failed to load Gateway Web Console',
    );
  });

  testWidgets('Gateway Web 管理台使用当前可达的局域网地址', (tester) async {
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async => GatewayProbeResult(
        baseUrl: baseUrl,
        reachable: true,
        latency: const Duration(milliseconds: 8),
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConsoleScreen(
          config: const AuthConfig(
            baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
            lanBaseUrl: 'http://192.0.2.142:8787',
            username: 'alice',
            token: 'app-token',
          ),
          resolver: resolver,
          contentBuilder: (context, plan, reload) => Center(
            child: Text(
              plan.consoleUri.toString(),
              textDirection: TextDirection.ltr,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(find.text('http://192.0.2.142:8787/console'), findsOneWidget);
  });

  testWidgets('Gateway 地址不可用时显示原因并允许重试', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: GatewayConsoleScreen(
          config: AuthConfig(
            baseUrl: 'https://gateway.example.com',
            username: 'alice',
            token: 'app-token',
            connectionMode: GatewayConnectionMode.lanOnly,
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(find.text('Gateway Web 管理台加载失败'), findsOneWidget);
    expect(find.text('已选择只用局域网，但还没有填写局域网地址。'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, '重试'), findsOneWidget);
    expect(find.byType(AppBar), findsOneWidget);
  });

  testWidgets('原生刷新复用解析流程，进行中不会再启动探测', (tester) async {
    final reload = ValueNotifier(0);
    addTearDown(reload.dispose);
    final probes = <Completer<GatewayProbeResult>>[];
    final resolver = GatewayConnectionResolver(
      probeCacheTtl: Duration.zero,
      probe: (_, _) {
        final probe = Completer<GatewayProbeResult>();
        probes.add(probe);
        return probe.future;
      },
    );
    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConsoleScreen(
          config: const AuthConfig(
            baseUrl: 'https://gateway.example.com',
            lanBaseUrl: 'http://192.0.2.17:8787',
            username: 'alice',
            token: 'app-token',
          ),
          resolver: resolver,
          showAppBar: false,
          reloadRequests: reload,
          contentBuilder: (_, _, _) => const Text('Console'),
        ),
      ),
    );
    reload.value++;
    expect(probes, hasLength(1));
    const result = GatewayProbeResult(
      baseUrl: 'http://192.0.2.17:8787',
      reachable: true,
    );
    probes.first.complete(result);
    await tester.pumpAndSettle();
    expect(find.text('Console'), findsOneWidget);

    reload.value++;
    reload.value++;
    expect(probes, hasLength(2));
    probes.last.complete(result);
    await tester.pumpAndSettle();
    expect(find.text('Console'), findsOneWidget);
    expect(find.byType(AppBar), findsNothing);
  });
}
