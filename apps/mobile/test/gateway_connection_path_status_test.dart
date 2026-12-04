import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_connection_path_status.dart';

void main() {
  const relaySnapshot = GatewayConnectionPathSnapshot(
    kind: GatewayConnectionPathKind.relay,
    baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
    gatewayId: 'gw-1234567890abcdef',
    confirmedAt: null,
    configIdentity: 'test',
  );

  testWidgets('Relay 快照显示可点击的中继连接标签', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: GatewayConnectionPathBadge(
            snapshot: relaySnapshot,
            namespaceName: '我的 Gateway',
            onOpenDiagnostics: () {},
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('gateway-relay-path-badge')), findsOne);
    expect(find.text('中继连接'), findsOneWidget);
    expect(find.byIcon(Icons.alt_route_rounded), findsOneWidget);
    expect(find.byIcon(Icons.cloud_outlined), findsNothing);
  });

  testWidgets('任务顶部栏模式使用中性色路径图标', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          appBar: AppBar(
            title: GatewayConnectionPathBadge(
              snapshot: relaySnapshot,
              namespaceName: '我的 Gateway',
              onOpenDiagnostics: () {},
              iconOnly: true,
            ),
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('gateway-relay-path-badge')), findsOne);
    final pathIconFinder = find.byIcon(Icons.alt_route_rounded);
    expect(pathIconFinder, findsOneWidget);
    expect(find.byIcon(Icons.cloud_outlined), findsNothing);
    expect(find.text('中继连接'), findsNothing);
    expect(find.byTooltip('中继连接'), findsOneWidget);
    final pathIcon = tester.widget<Icon>(pathIconFinder);
    final colorScheme = Theme.of(
      tester.element(find.byType(Scaffold)),
    ).colorScheme;
    expect(pathIcon.color, colorScheme.onSurfaceVariant);
    final badgeSize = tester.getSize(
      find.byKey(const ValueKey('gateway-relay-path-badge')),
    );
    expect(badgeSize.width, greaterThanOrEqualTo(40));
    expect(badgeSize.height, greaterThanOrEqualTo(40));
  });

  test('只有从非 Relay 进入 Relay 才需要提示', () {
    const unknown = GatewayConnectionPathSnapshot.unknown();
    const lan = GatewayConnectionPathSnapshot(
      kind: GatewayConnectionPathKind.lanDirect,
    );

    expect(isEnteringRelay(unknown, relaySnapshot), isTrue);
    expect(isEnteringRelay(lan, relaySnapshot), isTrue);
    expect(isEnteringRelay(relaySnapshot, relaySnapshot), isFalse);
    expect(isEnteringRelay(relaySnapshot, lan), isFalse);
  });

  test('中继轻提示在冷却窗口内不会重复触发', () {
    const lan = GatewayConnectionPathSnapshot(
      kind: GatewayConnectionPathKind.lanDirect,
    );
    final now = DateTime.utc(2026, 9, 20, 12);

    expect(
      shouldShowRelayConnectionNotice(
        previous: lan,
        next: relaySnapshot,
        lastShownAt: null,
        now: now,
      ),
      isTrue,
    );
    expect(
      shouldShowRelayConnectionNotice(
        previous: lan,
        next: relaySnapshot,
        lastShownAt: now.subtract(const Duration(seconds: 59)),
        now: now,
      ),
      isFalse,
    );
    expect(
      shouldShowRelayConnectionNotice(
        previous: lan,
        next: relaySnapshot,
        lastShownAt: now.subtract(const Duration(seconds: 60)),
        now: now,
      ),
      isTrue,
    );
    expect(
      shouldShowRelayConnectionNotice(
        previous: relaySnapshot,
        next: relaySnapshot,
        lastShownAt: null,
        now: now,
      ),
      isFalse,
    );
  });

  test('系统时间回拨后允许重新建立中继提示基准', () {
    const lan = GatewayConnectionPathSnapshot(
      kind: GatewayConnectionPathKind.lanDirect,
    );
    final now = DateTime.utc(2026, 9, 20, 12);

    expect(
      shouldShowRelayConnectionNotice(
        previous: lan,
        next: relaySnapshot,
        lastShownAt: now.add(const Duration(minutes: 1)),
        now: now,
      ),
      isTrue,
    );
  });

  testWidgets('非 Relay 快照不占用首页空间', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: GatewayConnectionPathBadge(
            snapshot: GatewayConnectionPathSnapshot(
              kind: GatewayConnectionPathKind.lanDirect,
              baseUrl: 'http://192.168.1.10:8787',
              configIdentity: 'test',
            ),
            namespaceName: '我的 Gateway',
            onOpenDiagnostics: _noop,
          ),
        ),
      ),
    );

    expect(
      find.byKey(const ValueKey('gateway-relay-path-badge')),
      findsNothing,
    );
    expect(find.text('中继连接'), findsNothing);
  });

  testWidgets('点击标签展示连接详情并可进入诊断', (tester) async {
    var diagnosticsOpened = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: GatewayConnectionPathBadge(
            snapshot: relaySnapshot,
            namespaceName: '我的 Gateway',
            onOpenDiagnostics: () => diagnosticsOpened = true,
          ),
        ),
      ),
    );

    await tester.tap(find.text('中继连接'));
    await tester.pumpAndSettle();

    expect(find.text('连接详情'), findsOneWidget);
    expect(find.text('我的 Gateway'), findsOneWidget);
    expect(find.text('gw-1234567890abcdef'), findsOneWidget);
    expect(
      find.text('https://relay.rcodex.org/gw-1234567890abcdef'),
      findsOneWidget,
    );
    expect(find.text('当前通过 rCoding 中继服务器连接 Gateway。'), findsOneWidget);

    await tester.tap(find.text('连接诊断'));
    await tester.pumpAndSettle();
    expect(diagnosticsOpened, isTrue);
    expect(find.text('连接详情'), findsNothing);
  });
}

void _noop() {}
