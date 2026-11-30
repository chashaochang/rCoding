import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_agent_relationship_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_card_parts.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_floating_panel.dart';

SessionSubagentModel task(int index, {bool metrics = false}) =>
    SessionSubagentModel(
      id: 'agent-$index',
      threadId: 'thread-$index',
      name: '任务 $index',
      status: 'pending',
      activitySummary: '摘要' * 300,
      updatedAt: '2026-11-02T12:00:00Z',
      toolCallCount: metrics ? 0 : null,
      lastToolActivityAt: metrics ? DateTime(2026, 11, 2, 11, 23) : null,
    );

Widget app(Widget child, {double scale = 1, bool dark = false}) => MaterialApp(
  theme: dark
      ? AppThemeFactory.developerDark()
      : AppThemeFactory.professionalLight(),
  builder: (context, child) => MediaQuery(
    data: MediaQuery.of(
      context,
    ).copyWith(textScaler: TextScaler.linear(scale), disableAnimations: true),
    child: child!,
  ),
  home: Scaffold(
    body: Align(alignment: Alignment.bottomCenter, child: child),
  ),
);

void main() {
  for (final width in [320.0, 360.0, 430.0]) {
    for (final scale in [1.0, 1.3, 2.0]) {
      for (final dark in [false, true]) {
        testWidgets('目录宽$width 字号$scale 深色$dark 有界且定点定位', (tester) async {
          tester.view.physicalSize = Size(width, 640);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          SessionSubagentModel? revealed;
          var legacyReveals = 0;
          final agents = List.generate(205, (i) => task(i, metrics: i == 0));
          await tester.pumpWidget(
            app(
              SessionSubagentFloatingPanel(
                snapshot: SessionSubagentSnapshotModel(
                  sessionId: 's',
                  threadId: 't',
                  updatedAt: '',
                  agents: agents,
                ),
                onReveal: () => legacyReveals++,
                onRevealAgent: (agent) => revealed = agent,
              ),
              scale: scale,
              dark: dark,
            ),
          );
          expect(find.byType(ListView), findsNothing);
          await tester.tap(find.byKey(const ValueKey('subagent-directory-toggle')));
          await tester.pumpAndSettle();
          expect(revealed, isNull);
          expect(legacyReveals, 0);
          expect(find.byType(BottomSheet), findsNothing);
          final directory = find.byKey(
            const ValueKey('subagent-inline-directory'),
          );
          expect(tester.getSize(directory).height, lessThanOrEqualTo(192));
          final delegate =
              tester.widget<ListView>(find.byType(ListView)).childrenDelegate
                  as SliverChildBuilderDelegate;
          expect(delegate.childCount, 200);
          expect(
            find.byType(SessionSubagentToolMetrics).evaluate().length,
            lessThan(12),
          );
          expect(find.textContaining('摘要'), findsNothing);
          expect(tester.getSize(directory).width, lessThanOrEqualTo(288));
          // 同时间按输入倒序，截断后的第199项位于目录首位。
          await tester.tap(find.byKey(const ValueKey('agent-199')));
          expect(revealed?.id, 'agent-199');
          expect(legacyReveals, 0);
          expect(tester.takeException(), isNull);
          await tester.pumpAndSettle();
          expect(find.byType(ListView), findsNothing);
        });
      }
    }
  }

  testWidgets('失败任务入口不会误报全部完成', (tester) async {
    await tester.pumpWidget(
      app(
        SessionSubagentFloatingPanel(
          snapshot: SessionSubagentSnapshotModel(
            sessionId: 's',
            threadId: 't',
            updatedAt: '',
            agents: [task(0).copyWith(status: 'failed')],
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('subagent-directory-toggle')));
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.priority_high_rounded), findsOneWidget);
    expect(find.textContaining('已完成'), findsNothing);
  });

  testWidgets('可靠指标显示0与工具时间，普通updatedAt不冒充指标', (tester) async {
    await tester.pumpWidget(
      app(
        Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SessionSubagentToolMetrics(agent: task(0, metrics: true)),
            SessionSubagentToolMetrics(agent: task(1)),
          ],
        ),
      ),
    );
    expect(find.text('工具调用 0'), findsOneWidget);
    expect(find.textContaining('最近工具活动'), findsOneWidget);
    expect(find.textContaining('11:23'), findsOneWidget);
    expect(find.textContaining('12:00'), findsNothing);
  });

  testWidgets('独立操作具有tooltip和44触控，pending禁用且停止采用error色', (tester) async {
    var pending = false;
    List<String>? stopped;
    var opened = 0;
    await tester.pumpWidget(
      app(
        StatefulBuilder(
          builder: (context, setState) {
            return SingleChildScrollView(
              child: SessionAgentRelationshipPanel(
                agents: [task(0)],
                expanded: true,
                showCompleted: false,
                onToggle: () {},
                onToggleCompleted: () {},
                onOpen: (_) => opened++,
                stopStatus: (_) => pending ? 'pending' : 'ready',
                onStop: (ids) {
                  stopped = ids;
                  setState(() => pending = true);
                },
              ),
            );
          },
        ),
      ),
    );
    final semantics = tester.ensureSemantics();
    // 当前 Flutter 在测试主体结束时检查句柄，需在主体内释放。
    for (final label in ['查看流水', '停止', '停止全部子 Agent']) {
      final finder = find.byTooltip(label);
      expect(finder, findsOneWidget);
      final size = tester.getSize(finder);
      expect(size.width, greaterThanOrEqualTo(44));
      expect(size.height, greaterThanOrEqualTo(44));
      expect(find.bySemanticsLabel(label), findsWidgets);
    }
    final stop = tester.widget<IconButton>(
      find
          .ancestor(of: find.byTooltip('停止'), matching: find.byType(IconButton))
          .first,
    );
    final theme = Theme.of(tester.element(find.byTooltip('停止')));
    expect(stop.color, theme.colorScheme.error);
    await tester.tap(find.byTooltip('查看流水'));
    expect(opened, 1);
    expect(stopped, isNull);
    await tester.tap(find.byTooltip('停止全部子 Agent'));
    await tester.pumpAndSettle();
    expect(stopped, ['thread-0']);
    expect(find.byTooltip('正在停止'), findsNWidgets(2));
    for (final widget in tester.widgetList<IconButton>(
      find.ancestor(
        of: find.byTooltip('正在停止'),
        matching: find.byType(IconButton),
      ),
    )) {
      expect(widget.onPressed, isNull);
    }
    semantics.dispose();
  });
}
