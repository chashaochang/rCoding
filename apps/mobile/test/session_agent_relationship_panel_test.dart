import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_agent_relationship_panel.dart';

const agents = [
  SessionSubagentModel(
    id: 'a',
    name: 'explorer',
    role: 'Explore',
    task: '检查登录流程与会话恢复逻辑',
    status: 'running',
    activitySummary: '正在读取 services/auth/session.ts，核对令牌续期和连接恢复。',
    threadId: 'a',
    updatedAt: '',
  ),
  SessionSubagentModel(
    id: 'b',
    name: 'reviewer',
    task: '验证权限边界',
    status: 'failed',
    error: '验证失败：缺少测试凭据。',
    activitySummary: '旧进度',
    threadId: 'b',
    updatedAt: '',
  ),
  SessionSubagentModel(
    id: 'c',
    name: 'tester',
    task: '验证登录表单',
    status: 'completed',
    result: '验证通过',
    updatedAt: '',
  ),
];
void main() {
  for (final width in [320.0, 360.0, 430.0]) {
    for (final scale in [1.0, 1.3, 2.0]) {
      for (final dark in [false, true]) {
        testWidgets('关系面板宽度$width 字号$scale 深色$dark', (tester) async {
          tester.view.physicalSize = Size(width, 1400);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          if (Platform.environment['AGENT_PANEL_SCREENSHOTS'] == '1') {
            final loader = FontLoader('AlibabaPuHuiTi')
              ..addFont(
                rootBundle.load(
                  'assets/fonts/alibaba-puhuiti-2/AlibabaPuHuiTi-2-55-Regular.ttf',
                ),
              );
            await tester.runAsync(loader.load);
            final icons = FontLoader('MaterialIcons')
              ..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'));
            await tester.runAsync(icons.load);
          }
          final boundary = GlobalKey();
          var expanded = true;
          var completed = false;
          var opened = 0;
          List<String>? stopped;
          await tester.pumpWidget(
            MaterialApp(
              theme: dark
                  ? AppThemeFactory.developerDark()
                  : AppThemeFactory.professionalLight(),
              home: Scaffold(
                body: RepaintBoundary(
                  key: boundary,
                  child: ColoredBox(
                    color: dark ? const Color(0xff111827) : Colors.white,
                    child: MediaQuery(
                      data: MediaQueryData(
                        size: Size(width, 1400),
                        disableAnimations: true,
                        textScaler: TextScaler.linear(scale),
                      ),
                      child: SingleChildScrollView(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: StatefulBuilder(
                            builder: (context, setState) =>
                                SessionAgentRelationshipPanel(
                                  agents: agents,
                                  expanded: expanded,
                                  showCompleted: completed,
                                  onToggle: () =>
                                      setState(() => expanded = !expanded),
                                  onToggleCompleted: () =>
                                      setState(() => completed = !completed),
                                  onOpen: (_) => opened++,
                                  stopStatus: (id) =>
                                      id == 'a' ? 'ready' : null,
                                  onStop: (ids) => stopped = ids,
                                ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          expect(find.text('验证登录表单'), findsOneWidget);
          expect(
            find.byKey(const ValueKey('agent-task-surface:c')),
            findsNothing,
          );
          expect(find.text('验证失败：缺少测试凭据。'), findsOneWidget);
          expect(find.text('旧进度'), findsNothing);
          final surface = tester.widget<Material>(
            find.byKey(const ValueKey('agent-relationship-surface')),
          );
          final shape = surface.shape! as RoundedRectangleBorder;
          expect(shape.side, BorderSide.none);
          expect(shape.borderRadius, BorderRadius.circular(8));
          expect(surface.elevation, 0);
          for (final key in [
            'agent-relationship-parent',
            'agent-task-surface:a',
          ]) {
            final node = tester.widget<Container>(find.byKey(ValueKey(key)));
            final decoration = node.decoration! as BoxDecoration;
            expect(decoration.border, isNull);
            expect(decoration.borderRadius, BorderRadius.circular(6));
            expect(decoration.boxShadow, isNull);
            expect(decoration.color, isNot(surface.color));
          }
          final actions = tester.getRect(
            find.byKey(const ValueKey('agent-task-actions:a')),
          );
          final taskRect = tester.getRect(
            find.byKey(const ValueKey('agent-task-surface:a')),
          );
          final titleRect = tester.getRect(find.text('检查登录流程与会话恢复逻辑'));
          final viewRect = tester.getRect(find.byTooltip('查看流水').first);
          final stopRect = tester.getRect(find.byTooltip('停止').first);
          expect(actions.width, 44);
          expect(actions.right, closeTo(taskRect.right - 6, 0.01));
          expect(actions.top, closeTo(taskRect.top + 5, 0.01));
          expect(actions.left, greaterThan(titleRect.right));
          expect(viewRect.bottom, lessThanOrEqualTo(stopRect.top));
          expect(viewRect.width, greaterThanOrEqualTo(44));
          expect(stopRect.height, greaterThanOrEqualTo(44));
          if (Platform.environment['AGENT_PANEL_SCREENSHOTS'] == '1' &&
              scale == 1) {
            final render =
                boundary.currentContext!.findRenderObject()
                    as RenderRepaintBoundary;
            await tester.runAsync(() async {
              final image = await render.toImage(pixelRatio: 1);
              final bytes = await image.toByteData(
                format: ui.ImageByteFormat.png,
              );
              await File(
                '/tmp/app-agent-panel-${width.toInt()}-${dark ? 'dark' : 'light'}.png',
              ).writeAsBytes(bytes!.buffer.asUint8List());
              image.dispose();
            });
          }
          await tester.ensureVisible(find.byTooltip('查看流水').first);
          await tester.tap(find.byTooltip('查看流水').first);
          expect(opened, 1);
          await tester.ensureVisible(find.byTooltip('停止').first);
          await tester.tap(find.byTooltip('停止').first);
          expect(stopped, ['a']);
          expect(find.text('已完成 1'), findsNothing);
          final completedToggle = find.byKey(
            const ValueKey('agent-completed-toggle'),
          );
          final completedRect = tester.getRect(completedToggle);
          final headerRect = tester.getRect(find.text('Agent 任务 · 3'));
          expect(completedRect.left, greaterThanOrEqualTo(headerRect.right));
          expect(completedRect.center.dy, closeTo(headerRect.center.dy, 0.01));
          expect(completedRect.height, greaterThanOrEqualTo(44));
          await tester.ensureVisible(
            find.byKey(const ValueKey('agent-completed-toggle')),
          );
          await tester.tap(
            find.byKey(const ValueKey('agent-completed-toggle')),
          );
          await tester.pumpAndSettle();
          expect(find.text('验证通过'), findsOneWidget);
          final completedTask = find.byKey(
            const ValueKey('agent-task-surface:c'),
          );
          expect(
            find.descendant(of: completedTask, matching: find.byTooltip('已完成')),
            findsOneWidget,
          );
          expect(
            find.descendant(of: completedTask, matching: find.text('已完成')),
            findsNothing,
          );
          await tester.ensureVisible(find.text('Agent 任务 · 3'));
          await tester.tap(find.text('Agent 任务 · 3'));
          await tester.pumpAndSettle();
          expect(find.text('主 Agent'), findsNothing);
          expect(find.text('检查登录流程与会话恢复逻辑'), findsOneWidget);
          expect(find.text('验证权限边界'), findsOneWidget);
          expect(find.text('验证登录表单'), findsOneWidget);
          expect(find.byTooltip('查看流水'), findsNothing);
          // 整组收起但完成组状态仍为展开时，点击计数不能反向收起完成项。
          await tester.tap(
            find.byKey(const ValueKey('agent-completed-toggle')),
          );
          await tester.pumpAndSettle();
          expect(find.text('验证通过'), findsOneWidget);
          expect(find.text('主 Agent'), findsOneWidget);
          await tester.tap(
            find.byKey(const ValueKey('agent-completed-toggle')),
          );
          await tester.pumpAndSettle();
          expect(find.text('验证通过'), findsNothing);
          expect(
            find.byKey(const ValueKey('agent-completed-summary')),
            findsOneWidget,
          );
          expect(tester.takeException(), isNull);
        });
      }
    }
  }
  testWidgets('整组和完成组均收起时计数直接打开完成任务', (tester) async {
    var expanded = false;
    var completed = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => SessionAgentRelationshipPanel(
              agents: [agents.last],
              expanded: expanded,
              showCompleted: completed,
              onToggle: () => setState(() => expanded = !expanded),
              onToggleCompleted: () => setState(() => completed = !completed),
              onOpen: (_) {},
              stopStatus: (_) => null,
              onStop: (_) {},
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('agent-completed-toggle')));
    await tester.pump();
    expect(expanded, isTrue);
    expect(completed, isTrue);
    expect(find.text('验证通过'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('全部完成折叠显示子任务而非孤立主Agent，摘要可展开', (tester) async {
    var showCompleted = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: StatefulBuilder(
              builder: (context, setState) => SessionAgentRelationshipPanel(
                agents: [agents.last],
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
    expect(find.text('主 Agent'), findsNothing);
    expect(find.text('验证登录表单'), findsOneWidget);
    expect(find.text('验证通过'), findsNothing);
    await tester.tap(find.text('验证登录表单'));
    await tester.pump();
    expect(find.text('验证通过'), findsOneWidget);
    expect(find.text('主 Agent'), findsOneWidget);
  });

  testWidgets('整组折叠最多显示三个最近子任务且点击摘要展开', (tester) async {
    var expanded = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: StatefulBuilder(
              builder: (context, setState) => SessionAgentRelationshipPanel(
                agents: List.generate(
                  200,
                  (i) => SessionSubagentModel(
                    id: '$i',
                    name: '子任务$i',
                    status: 'completed',
                    updatedAt: '',
                  ),
                ),
                expanded: expanded,
                showCompleted: false,
                onToggle: () => setState(() => expanded = !expanded),
                onToggleCompleted: () {},
                onOpen: (_) {},
                stopStatus: (_) => null,
                onStop: (_) {},
              ),
            ),
          ),
        ),
      ),
    );
    expect(find.text('Agent 任务 · 200'), findsOneWidget);
    for (final i in [199, 198, 197]) {
      expect(find.text('子任务$i'), findsOneWidget);
    }
    expect(find.text('子任务196'), findsNothing);
    expect(find.text('主 Agent'), findsNothing);
    await tester.tap(find.text('子任务199'));
    await tester.pump();
    expect(find.byKey(const ValueKey('agent-collapsed-summary')), findsNothing);
    expect(
      find.byKey(const ValueKey('agent-completed-summary')),
      findsOneWidget,
    );
  });

  testWidgets('200项上限及超长任务正文不横向溢出', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 280,
            child: SingleChildScrollView(
              child: SessionAgentRelationshipPanel(
                agents: List.generate(
                  205,
                  (i) => SessionSubagentModel(
                    id: '$i',
                    name: 'x' * 2000,
                    task: '任务' * 2000,
                    status: 'pending',
                    activitySummary: '输出' * 2000,
                    updatedAt: '',
                  ),
                ),
                expanded: true,
                showCompleted: false,
                onToggle: () {},
                onToggleCompleted: () {},
                onOpen: (_) {},
                stopStatus: (_) => null,
                onStop: (_) {},
              ),
            ),
          ),
        ),
      ),
    );
    expect(find.text('Agent 任务 · 200'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
