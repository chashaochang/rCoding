import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/widgets/system_event_card.dart';

void main() {
  testWidgets('approval-requested uses compact expandable card', (
    WidgetTester tester,
  ) async {
    const message = ChatMessageModel(
      id: 'approval-requested-1',
      type: 'system',
      text:
          '检测到新的授权申请，请先确认后再继续执行。\n待确认内容：item/commandExecution/requestApproval',
      timestamp: '2026-05-21T10:01:00',
      isComplete: true,
      eventType: 'approval-requested',
      details: [
        ChatMessageDetail(
          title: '授权类型',
          body: 'item/commandExecution/requestApproval',
        ),
      ],
    );

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SystemEventCard(message: message)),
      ),
    );

    expect(find.text('授权申请'), findsOneWidget);
    expect(find.text('05-21 10:01'), findsOneWidget);
    expect(find.byType(ExpansionTile), findsNothing);
    expect(find.byIcon(Icons.expand_more_rounded), findsNothing);
    expect(find.byIcon(Icons.expand_less_rounded), findsNothing);
    expect(find.text('授权类型'), findsNothing);

    await tester.tap(find.text('授权申请'));
    await tester.pumpAndSettle();

    expect(find.text('授权类型'), findsOneWidget);
    expect(find.text('item/commandExecution/requestApproval'), findsOneWidget);
    expect(find.byIcon(Icons.expand_more_rounded), findsNothing);
    expect(find.byIcon(Icons.expand_less_rounded), findsNothing);
  });

  testWidgets('command event uses the same compact expandable row', (
    WidgetTester tester,
  ) async {
    const message = ChatMessageModel(
      id: 'command-1',
      type: 'command',
      text: 'git status --short --branch',
      timestamp: '2026-05-23T12:30:00',
      isComplete: true,
      tag: 'Git',
      details: [
        ChatMessageDetail(title: '输出', body: '## main\n M lib/main.dart'),
      ],
    );

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SystemEventCard(message: message)),
      ),
    );

    expect(find.text('Git'), findsOneWidget);
    expect(find.text('05-23 12:30'), findsOneWidget);
    expect(find.byType(Card), findsNothing);
    expect(find.byType(ExpansionTile), findsNothing);
    expect(find.byIcon(Icons.expand_more_rounded), findsNothing);
    expect(find.byIcon(Icons.expand_less_rounded), findsNothing);
    final summaryText = tester.widget<Text>(
      find.text('git status --short --branch'),
    );
    expect(summaryText.maxLines, 1);
    final row = tester.widget<Row>(find.byType(Row).first);
    expect(row.crossAxisAlignment, CrossAxisAlignment.center);
    expect(find.text('输出'), findsNothing);

    await tester.tap(find.text('Git'));
    await tester.pumpAndSettle();

    expect(find.text('输出'), findsOneWidget);
    expect(find.text('## main\n M lib/main.dart'), findsOneWidget);
  });
}
