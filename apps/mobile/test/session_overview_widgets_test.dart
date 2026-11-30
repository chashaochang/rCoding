import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/session_overview_widgets.dart';

void main() {
  testWidgets('progress metrics render as four compact cards', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionOverviewMetricGrid(
            metrics: const [
              SessionOverviewMetricData(
                icon: Icons.chat_bubble_outline,
                label: '助手回复',
                value: '8',
              ),
              SessionOverviewMetricData(
                icon: Icons.terminal,
                label: '命令/变更',
                value: '3',
              ),
              SessionOverviewMetricData(
                icon: Icons.verified_user_outlined,
                label: '待授权',
                value: '1',
                highlight: true,
              ),
              SessionOverviewMetricData(
                icon: Icons.fact_check_outlined,
                label: '待输入',
                value: '0',
              ),
            ],
          ),
        ),
      ),
    );

    expect(
      find.byKey(const ValueKey('session-overview-metric-grid')),
      findsOneWidget,
    );
    expect(find.byType(SessionOverviewMetricCard), findsNWidgets(4));
    expect(find.text('助手回复'), findsOneWidget);
    expect(find.text('命令/变更'), findsOneWidget);
    expect(find.text('待授权'), findsOneWidget);
    expect(find.text('待输入'), findsOneWidget);
  });

  testWidgets('usage overview keeps two primary cards and detail rows', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionUsageOverview(
            currentValue: '22.2M',
            totalValue: '502M',
            inputOutputValue: '420M / 82M',
            cacheReasoningValue: '18M / 4M',
            contextLimitValue: '200K',
          ),
        ),
      ),
    );

    expect(
      find.byKey(const ValueKey('session-usage-overview')),
      findsOneWidget,
    );
    expect(find.byType(SessionOverviewMetricCard), findsNWidgets(2));
    expect(
      find.byKey(const ValueKey('session-usage-detail-panel')),
      findsOneWidget,
    );
    expect(find.text('本轮'), findsOneWidget);
    expect(find.text('总用量'), findsOneWidget);
    expect(find.text('输入 / 输出'), findsOneWidget);
    expect(find.text('缓存 / 推理'), findsOneWidget);
    expect(find.text('Context 上限'), findsOneWidget);
  });

  testWidgets(
    'session meta row supports full selectable value and trailing action',
    (WidgetTester tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SessionMetaRow(
              icon: Icons.folder_outlined,
              label: '工作区',
              value: r'C:\Users\developer\projects\remote_vibecoding_app',
              maxLines: null,
              selectable: true,
              trailing: IconButton(
                onPressed: () {},
                icon: const Icon(Icons.copy_rounded),
              ),
            ),
          ),
        ),
      );

      expect(find.byType(SelectableText), findsOneWidget);
      expect(find.byIcon(Icons.copy_rounded), findsOneWidget);
      final value = tester.widget<SelectableText>(find.byType(SelectableText));
      expect(value.maxLines, isNull);
    },
  );
}
