import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_plan_snapshot.dart';
import 'package:remote_vibecoding_mobile/widgets/session_plan_floating_panel.dart';

void main() {
  const snapshot = SessionPlanSnapshotModel(
    sessionId: 'session-1',
    threadId: 'thread-1',
    turnId: 'turn-1',
    explanation: '先确认协议，再更新 App。',
    updatedAt: '2026-06-18T10:00:00.000Z',
    steps: [
      SessionPlanStepModel(
        step: '确认 app-server 计划事件',
        status: SessionPlanStepModel.completed,
      ),
      SessionPlanStepModel(
        step: '接入移动端浮窗',
        status: SessionPlanStepModel.inProgress,
      ),
      SessionPlanStepModel(step: '补充测试', status: SessionPlanStepModel.pending),
    ],
  );

  testWidgets('展开态直接展示紧凑任务清单', (tester) async {
    var collapsed = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => SessionPlanFloatingPanel(
              snapshot: snapshot,
              collapsed: collapsed,
              onToggleCollapsed: () {
                setState(() => collapsed = !collapsed);
              },
            ),
          ),
        ),
      ),
    );

    expect(find.text('执行计划'), findsNothing);
    expect(find.text('2/3'), findsOneWidget);
    expect(find.text('先确认协议，再更新 App。'), findsNothing);
    expect(find.text('确认 app-server 计划事件'), findsOneWidget);
    expect(find.text('接入移动端浮窗'), findsOneWidget);
    expect(find.text('补充测试'), findsOneWidget);
    expect(find.text('已完成'), findsNothing);
    expect(find.text('进行中'), findsNothing);
    expect(find.text('待处理'), findsNothing);
    expect(find.byIcon(Icons.check_rounded), findsNothing);
    expect(find.byIcon(Icons.sync_rounded), findsNothing);
    expect(find.byIcon(Icons.circle_outlined), findsNothing);
    expect(find.byIcon(Icons.keyboard_arrow_up_rounded), findsOneWidget);
    expect(find.byType(IconButton), findsNothing);
    expect(find.byType(SingleChildScrollView), findsNothing);
    expect(find.byType(CustomPaint), findsWidgets);

    await tester.tap(find.text('补充测试'));
    await tester.pump();

    expect(collapsed, isTrue);
    expect(find.text('接入移动端浮窗'), findsOneWidget);
    expect(find.text('确认 app-server 计划事件'), findsNothing);
    expect(find.text('补充测试'), findsNothing);
    expect(find.text('2/3'), findsOneWidget);
    expect(find.byIcon(Icons.keyboard_arrow_down_rounded), findsOneWidget);
  });

  testWidgets('收起态只展示当前任务', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionPlanFloatingPanel(
            snapshot: snapshot,
            collapsed: true,
            onToggleCollapsed: _noop,
          ),
        ),
      ),
    );

    expect(find.text('执行计划'), findsNothing);
    expect(find.text('接入移动端浮窗'), findsOneWidget);
    expect(find.text('2/3'), findsOneWidget);
    expect(find.text('确认 app-server 计划事件'), findsNothing);
    expect(find.text('补充测试'), findsNothing);
    expect(find.text('先确认协议，再更新 App。'), findsNothing);
    expect(find.byIcon(Icons.sync_rounded), findsNothing);
    expect(find.byIcon(Icons.keyboard_arrow_down_rounded), findsOneWidget);
    expect(find.byType(CustomPaint), findsWidgets);
  });

  testWidgets('长任务展开后按屏幕宽度换行完整展示', (tester) async {
    const longSnapshot = SessionPlanSnapshotModel(
      sessionId: 'session-1',
      threadId: 'thread-1',
      turnId: 'turn-1',
      updatedAt: '2026-06-18T10:00:00.000Z',
      steps: [
        SessionPlanStepModel(
          step: '这是一条很长的计划任务文字，用来验证展开后的浮窗不会内部滚动也不会省略内容',
          status: SessionPlanStepModel.inProgress,
        ),
      ],
    );

    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Center(
            child: SessionPlanFloatingPanel(
              snapshot: longSnapshot,
              collapsed: false,
              onToggleCollapsed: _noop,
            ),
          ),
        ),
      ),
    );

    expect(find.textContaining('这是一条很长的计划任务文字'), findsOneWidget);
    expect(find.byType(SingleChildScrollView), findsNothing);
    final panelBox = tester.renderObject<RenderBox>(
      find.byType(SessionPlanFloatingPanel),
    );
    expect(panelBox.size.width, lessThanOrEqualTo(320));
    expect(panelBox.size.height, greaterThan(36));
  });
}

void _noop() {}
