import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/session_subagent_display_order.dart';
import 'package:remote_vibecoding_mobile/widgets/session_agent_relationship_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_floating_panel.dart';

SessionSubagentModel agent(String id, String status, [String updatedAt = '']) =>
    SessionSubagentModel(
      id: id,
      name: id,
      status: status,
      updatedAt: updatedAt,
    );

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    binding.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
  });
  tearDown(
    () => binding.platformDispatcher.clearAccessibilityFeaturesTestValue(),
  );
  final mixed = [
    agent('done-old', 'completed', '2026-11-02T10:00:00Z'),
    agent('active-new', 'running', '2026-11-02T12:00:00Z'),
    agent('failed-old', 'failed', '2026-11-02T10:00:00Z'),
    agent('active-old', 'pending', '2026-11-02T10:00:00Z'),
    agent('done-new', 'completed', '2026-11-02T14:00:00Z'),
    agent('interrupted-new', 'interrupted', '2026-11-02T13:00:00Z'),
    agent('approval', 'waitingApproval', '2026-11-02T11:00:00Z'),
  ];
  const expectedIds = [
    'active-new',
    'approval',
    'active-old',
    'interrupted-new',
    'failed-old',
    'done-new',
    'done-old',
  ];

  test('保留状态组且各组按更新时间倒序，不修改输入', () {
    final original = List<SessionSubagentModel>.unmodifiable(mixed);
    expect(
      orderSessionSubagentsForDisplay(original).map((a) => a.id),
      expectedIds,
    );
    expect(original, orderedEquals(mixed));
    expect(orderSessionSubagentsForDisplay([]), isEmpty);
  });

  test('同时间按输入倒序，缺失和非法时间固定组尾且可重复排序', () {
    final input = [
      agent('new', 'running', '2026-11-02T12:00:00Z'),
      agent('invalid', 'running', 'not-a-date'),
      agent('old', 'running', '2026-11-02T10:00:00Z'),
      agent('same', 'running', '2026-11-02T20:00:00+08:00'),
      agent('empty', 'running'),
      agent('spaces', 'running', '   '),
      agent('done', 'completed', '2026-11-03T12:00:00Z'),
    ];
    for (var i = 0; i < 3; i++) {
      expect(orderSessionSubagentsForDisplay(input).map((a) => a.id), [
        'same',
        'new',
        'old',
        'spaces',
        'empty',
        'invalid',
        'done',
      ]);
    }
  });

  test('仅排序前200条展示副本，不扩大保留窗口', () {
    final input = List.generate(205, (i) => agent('$i', 'running'));
    final output = orderSessionSubagentsForDisplay(input);
    expect(output.map((a) => a.id), List.generate(200, (i) => '${199 - i}'));
    expect(input.first.id, '0');
    expect(input.length, 205);
  });

  test('200项有界排序性能样本', () {
    final input = List.generate(
      200,
      (i) => agent(
        '$i',
        i.isEven ? 'running' : 'completed',
        DateTime.utc(2026, 11, 2, 0, i).toIso8601String(),
      ),
    );
    final watch = Stopwatch()..start();
    for (var i = 0; i < 1000; i++) {
      orderSessionSubagentsForDisplay(input);
    }
    watch.stop();
    // 合成数据仅记录成本，不设易受机器负载影响的毫秒门槛。
    debugPrint(
      '[performance] 200 agents, 1000 sorts: ${watch.elapsedMicroseconds}us',
    );
  });

  testWidgets('关系卡分组倒序并保留完成折叠', (tester) async {
    var showCompleted = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: StatefulBuilder(
              builder: (context, setState) => SessionAgentRelationshipPanel(
                agents: mixed,
                expanded: true,
                showCompleted: showCompleted,
                onToggle: () {},
                onToggleCompleted: () =>
                    setState(() => showCompleted = !showCompleted),
                onOpen: (_) {},
                stopStatus: (_) => null,
                onStop: (_) {},
              ),
            ),
          ),
        ),
      ),
    );
    expect(
      find.byKey(const ValueKey('agent-task-surface:done-new')),
      findsNothing,
    );
    await tester.ensureVisible(
      find.byKey(const ValueKey('agent-completed-toggle')),
    );
    await tester.tap(find.byKey(const ValueKey('agent-completed-toggle')));
    await tester.pumpAndSettle();
    final tops = [
      for (final id in expectedIds)
        tester.getTopLeft(find.byKey(ValueKey('agent-task-surface:$id'))).dy,
    ];
    expect(tops, orderedEquals([...tops]..sort()));
    expect(tester.takeException(), isNull);
  });

  testWidgets('就地目录按同样顺序懒布局且点击仍定位对应任务', (tester) async {
    String? revealed;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionSubagentFloatingPanel(
            snapshot: SessionSubagentSnapshotModel(
              sessionId: 'session',
              threadId: 'parent',
              updatedAt: '',
              agents: mixed,
            ),
            onRevealAgent: (agent) => revealed = agent.id,
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('subagent-directory-toggle')));
    await tester.pumpAndSettle();
    final list = tester.widget<ListView>(find.byType(ListView));
    final delegate = list.childrenDelegate as SliverChildBuilderDelegate;
    final context = tester.element(find.byType(ListView));
    // 检查懒构建的全部索引，避免仅检查首屏漏掉完成组顺序。
    expect(delegate.childCount, expectedIds.length);
    for (var i = 0; i < expectedIds.length; i++) {
      expect(delegate.builder(context, i)!.key, ValueKey(expectedIds[i]));
    }
    await tester.tap(find.byKey(const ValueKey('active-new')));
    expect(revealed, 'active-new');
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('subagent-directory-toggle')));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('done-new')),
      100,
      scrollable: find.byType(Scrollable),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('done-new')));
    expect(revealed, 'done-new');
    expect(tester.takeException(), isNull);
  });
}
