import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_namespace_quick_switch.dart';

void main() {
  testWidgets('空间快速切换入口在窄宽度下单行省略且整行可点', (tester) async {
    var pressed = 0;
    const namespace = GatewayNamespace(
      id: 'space-a',
      name: '这是一个非常长的家庭开发服务器空间名称',
      config: AuthConfig(
        baseUrl: 'https://one.example.com',
        username: 'alice',
        token: 'token-a',
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 156,
            child: GatewayNamespaceQuickSwitchButton(
              namespace: namespace,
              enabled: true,
              onPressed: (_) => pressed += 1,
            ),
          ),
        ),
      ),
    );

    expect(find.byIcon(Icons.keyboard_arrow_down_rounded), findsOneWidget);
    expect(find.byTooltip('切换空间 · ${namespace.name}'), findsOneWidget);
    final label = tester.widget<Text>(find.text(namespace.name));
    expect(label.maxLines, 1);
    expect(label.overflow, TextOverflow.ellipsis);
    expect(tester.takeException(), isNull);
    expect(
      tester
          .getSize(find.byKey(const ValueKey('gateway-namespace-quick-switch')))
          .height,
      greaterThanOrEqualTo(48),
    );

    await tester.tap(
      find.byKey(const ValueKey('gateway-namespace-quick-switch')),
    );
    expect(pressed, 1);
  });

  testWidgets('空间列表直接切换且异步激活期间阻止重复点击', (tester) async {
    const first = GatewayNamespace(
      id: 'space-a',
      name: '家庭服务器',
      config: AuthConfig(
        baseUrl: 'https://one.example.com',
        username: 'alice',
        token: 'token-a',
      ),
    );
    const second = GatewayNamespace(
      id: 'space-b',
      name: '办公室服务器',
      config: AuthConfig(
        baseUrl: 'https://two.example.com',
        username: 'alice',
        token: 'token-b',
      ),
    );
    final activation = Completer<GatewayNamespace>();
    final requestedIds = <String>[];
    GatewayNamespace? selected;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(240, 48)),
              onPressed: () async {
                selected = await showGatewayNamespaceQuickSwitchMenu(
                  context: context,
                  currentNamespace: first,
                  namespaces: const [first, second],
                  onActivate: (namespaceId) {
                    requestedIds.add(namespaceId);
                    return activation.future;
                  },
                  onActivationFailed: () {},
                );
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    expect(find.text('切换空间'), findsOneWidget);
    expect(find.text('家庭服务器'), findsOneWidget);
    expect(find.text('办公室服务器'), findsOneWidget);
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    expect(find.textContaining('切换到'), findsNothing);

    await tester.tap(find.text('办公室服务器'));
    await tester.pump();
    expect(requestedIds, ['space-b']);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    await tester.tap(find.text('办公室服务器'));
    await tester.tap(find.text('家庭服务器'));
    await tester.pump();
    expect(requestedIds, ['space-b']);

    activation.complete(second);
    await tester.pumpAndSettle();
    expect(selected?.id, 'space-b');
    expect(find.text('切换空间'), findsNothing);
  });

  testWidgets('空间激活失败时保留弹窗并恢复可操作状态', (tester) async {
    const first = GatewayNamespace(
      id: 'space-a',
      name: '家庭服务器',
      config: AuthConfig(
        baseUrl: 'https://one.example.com',
        username: 'alice',
        token: 'token-a',
      ),
    );
    const second = GatewayNamespace(
      id: 'space-b',
      name: '办公室服务器',
      config: AuthConfig(
        baseUrl: 'https://two.example.com',
        username: 'alice',
        token: 'token-b',
      ),
    );
    var failures = 0;
    var attempts = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(240, 48)),
              onPressed: () => showGatewayNamespaceQuickSwitchMenu(
                context: context,
                currentNamespace: first,
                namespaces: const [first, second],
                onActivate: (_) async {
                  attempts += 1;
                  throw StateError('activate failed');
                },
                onActivationFailed: () => failures += 1,
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('办公室服务器'));
    await tester.pumpAndSettle();

    expect(attempts, 1);
    expect(failures, 1);
    expect(find.text('切换空间'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);

    await tester.tap(find.text('办公室服务器'));
    await tester.pumpAndSettle();
    expect(attempts, 2);
    expect(failures, 2);
  });
}
