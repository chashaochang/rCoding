import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/widgets/session_event_inspector_sheet.dart';

void main() {
  const events = [
    GatewayEvent(
      type: 'session-status',
      timestamp: '2026-05-24T08:10:00Z',
      sessionId: 'session-1',
      payload: {'eventType': 'thread/started', 'status': 'running'},
    ),
    GatewayEvent(
      type: 'session-output',
      timestamp: '2026-05-24T08:11:00Z',
      sessionId: 'session-1',
      payload: {
        'eventType': 'item/commandExecution/outputDelta',
        'stream': 'stdout',
        'chunk': 'npm test passed',
      },
    ),
  ];

  testWidgets('inspector is framed as session diagnostics', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SessionEventInspectorSheet(events: events)),
      ),
    );

    expect(find.text('会话诊断'), findsOneWidget);
    expect(find.text('详细事件'), findsNothing);
    expect(find.text('用于排查显示、授权、用量和连接问题；代码变更的日常审阅请到 文件 > 改动。'), findsOneWidget);
    expect(find.text('最近 2 条底层事件，默认只看摘要。'), findsOneWidget);
  });

  testWidgets('raw payload stays hidden until an event is expanded', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SessionEventInspectorSheet(events: events)),
      ),
    );

    expect(find.text('原始数据'), findsNothing);
    expect(find.textContaining('"status": "running"'), findsNothing);

    await tester.tap(find.text('thread/started').hitTestable());
    await tester.pumpAndSettle();

    expect(find.text('原始数据'), findsOneWidget);
    expect(find.textContaining('"status": "running"'), findsOneWidget);
  });
}
