import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_event_page.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_detail_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_floating_panel.dart';

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    binding.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
  });
  tearDown(
    () => binding.platformDispatcher.clearAccessibilityFeaturesTestValue(),
  );
  const snapshot = SessionSubagentSnapshotModel(
    sessionId: 'session-1',
    threadId: 'thread-1',
    turnId: 'turn-1',
    updatedAt: '2026-06-20T10:00:00.000Z',
    agents: [
      SessionSubagentModel(
        id: 'agent-a',
        name: 'Dewey',
        status: SessionSubagentModel.running,
        threadId: 'child-thread-a',
        task: 'security_review',
        summary: '正在检查权限边界',
        activityType: 'command',
        activitySummary: '执行命令：flutter test',
        lastActivityAt: '2026-06-20T09:59:59.000Z',
        updatedAt: '2026-06-20T10:00:00.000Z',
      ),
      SessionSubagentModel(
        id: 'agent-b',
        name: '测试检查',
        status: SessionSubagentModel.completed,
        result: '测试通过',
        updatedAt: '2026-06-20T10:00:01.000Z',
      ),
      SessionSubagentModel(
        id: 'agent-c',
        name: '代码检查',
        status: SessionSubagentModel.interrupted,
        activityType: 'interrupted',
        activitySummary: '子 Agent 已中断',
        lastActivityAt: '2026-06-20T10:00:02.000Z',
        updatedAt: '2026-06-20T10:00:02.000Z',
      ),
    ],
  );

  testWidgets('浮窗展示当前子智能体和图标状态', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Center(child: SessionSubagentFloatingPanel(snapshot: snapshot)),
        ),
      ),
    );

    expect(find.text('3'), findsOneWidget);
    expect(find.textContaining('个进行中'), findsNothing);
    expect(find.text('运行中'), findsNothing);
    expect(find.byIcon(Icons.sync_rounded), findsNothing);
    expect(find.byType(CustomPaint), findsWidgets);
  });

  testWidgets('点击浮窗就地展开有界目录而非总览抽屉', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Center(child: SessionSubagentFloatingPanel(snapshot: snapshot)),
        ),
      ),
    );

    await tester.tap(find.byType(SessionSubagentFloatingPanel));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.byType(BottomSheet), findsNothing);
    expect(
      find.byKey(const ValueKey('subagent-inline-directory')),
      findsOneWidget,
    );
    expect(find.byTooltip('security_review · 进行中'), findsOneWidget);
    expect(find.text('执行命令：flutter test'), findsNothing);
    expect(find.textContaining('最近活动'), findsNothing);
    expect(find.byType(CustomPaint), findsWidgets);
  });

  testWidgets('全部完成后仍显示 Agent 活动入口', (tester) async {
    const completedSnapshot = SessionSubagentSnapshotModel(
      sessionId: 'session-1',
      threadId: 'thread-1',
      updatedAt: '2026-06-20T10:00:01.000Z',
      agents: [
        SessionSubagentModel(
          id: 'agent-done',
          name: '代码检查',
          status: SessionSubagentModel.completed,
          result: '检查完成',
          updatedAt: '2026-06-20T10:00:01.000Z',
        ),
      ],
    );

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Center(
            child: SessionSubagentFloatingPanel(snapshot: completedSnapshot),
          ),
        ),
      ),
    );

    expect(find.text('1'), findsOneWidget);
    await tester.tap(find.byType(SessionSubagentFloatingPanel));
    await tester.pumpAndSettle();
    expect(find.text('已完成'), findsNothing);
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    expect(find.byTooltip('代码检查 · 已完成'), findsOneWidget);
  });

  for (final width in [320.0, 390.0, 840.0]) {
    for (final textScale in [1.0, 2.0]) {
      for (final status in ['mixed', 'completed', 'interrupted']) {
        testWidgets('Agent 栏左右分区 $width / $textScale / $status', (
          tester,
        ) async {
          tester.view.physicalSize = Size(width, 900);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          final panelSnapshot = SessionSubagentSnapshotModel(
            sessionId: snapshot.sessionId,
            threadId: snapshot.threadId,
            updatedAt: snapshot.updatedAt,
            agents: status == 'mixed'
                ? snapshot.agents
                : [snapshot.agents[status == 'completed' ? 1 : 2]],
          );
          await tester.pumpWidget(
            MaterialApp(
              builder: (context, child) => MediaQuery(
                data: MediaQuery.of(
                  context,
                ).copyWith(textScaler: TextScaler.linear(textScale)),
                child: child!,
              ),
              home: Scaffold(
                body: Center(
                  child: SessionSubagentFloatingPanel(snapshot: panelSnapshot),
                ),
              ),
            ),
          );

          final panelRect = tester.getRect(
            find.byType(SessionSubagentFloatingPanel),
          );
          expect(panelRect.width, lessThan(150));
          expect(panelRect.height, greaterThanOrEqualTo(44));
          expect(find.text('${panelSnapshot.agents.length}'), findsOneWidget);
          expect(tester.takeException(), isNull);
        });
      }
    }
  }

  testWidgets('窄屏长活动摘要不会造成布局溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: SessionSubagentFloatingPanel(snapshot: snapshot),
          ),
        ),
      ),
    );

    expect(tester.takeException(), isNull);
    expect(find.text('3'), findsOneWidget);
  });

  testWidgets('点击具体子 Agent 打开独立流水详情', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SessionSubagentFloatingPanel(
              snapshot: snapshot,
              gatewayConfig: const AuthConfig(
                baseUrl: 'https://code.example.com',
                username: 'tester',
                token: 'token',
              ),
              sessionId: 'session-1',
              namespaceId: 'space-1',
              gatewayApi: _FakeSubagentGatewayApi(),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.byType(SessionSubagentFloatingPanel));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('agent-a')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('检查完成'), findsOneWidget);
    expect(find.byIcon(Icons.close_rounded), findsWidgets);
  });

  testWidgets('Claude 子工具从独立历史进入详情并合并实时终态', (tester) async {
    final api = _DeferredSubagentGatewayApi();
    final liveEvents = StreamController<GatewayEvent>.broadcast();
    addTearDown(liveEvents.close);
    GatewayEvent tool(String status, {String thread = 'child-thread-a'}) =>
        GatewayEvent(
          type: 'session-subagent-output',
          sessionId: 'session-1',
          timestamp: status == 'running'
              ? '2026-10-28T10:00:00Z'
              : '2026-10-28T10:00:01Z',
          payload: {
            'threadId': thread,
            'agentId': 'agent-a',
            'eventType': status == 'running'
                ? 'item/started'
                : 'item/completed',
            'jsonPayload': {
              'sourceProvider': 'claude-code',
              'turnId': 'turn',
              'item': {
                'id': 'read-1',
                'type': 'claudeTool',
                'toolName': 'Read',
                'input': {'file_path': 'README.md'},
                'output': '文件内容',
                'status': status,
              },
            },
          },
        );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionSubagentDetailSheet(
            config: const AuthConfig(
              baseUrl: 'https://code.example.com',
              username: 'tester',
              token: 'token',
            ),
            sessionId: 'session-1',
            namespaceId: 'space-1',
            agent: _detailAgent,
            liveEvents: liveEvents.stream,
            gatewayApi: api,
          ),
        ),
      ),
    );
    api.complete(
      SessionSubagentEventPage(
        agent: _detailAgent,
        events: [tool('running')],
        hasMore: false,
        nextBefore: null,
        nextAfter: null,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('Read · 执行中'), findsOneWidget);
    liveEvents.add(tool('failed', thread: 'other-thread'));
    await tester.pump();
    expect(find.text('Read · 执行中'), findsOneWidget);
    liveEvents.add(tool('failed'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Read · 执行失败'), findsOneWidget);
    expect(find.text('Read · 执行中'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('首屏加载期间的实时结果会在历史过程之后稳定合并', (tester) async {
    final api = _DeferredSubagentGatewayApi();
    final liveEvents = StreamController<GatewayEvent>.broadcast();
    addTearDown(liveEvents.close);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionSubagentDetailSheet(
            config: const AuthConfig(
              baseUrl: 'https://code.example.com',
              username: 'tester',
              token: 'token',
            ),
            sessionId: 'session-1',
            namespaceId: 'space-1',
            agent: _detailAgent,
            liveEvents: liveEvents.stream,
            gatewayApi: api,
          ),
        ),
      ),
    );

    liveEvents.add(
      _subagentMessageEvent(
        id: 'final-message',
        text: '最终结论',
        timestamp: '2026-06-20T10:00:03.000Z',
      ),
    );
    api.complete(
      SessionSubagentEventPage(
        agent: _detailAgent,
        events: [
          _subagentMessageEvent(
            id: 'history-message',
            text: '先完成前置检查',
            timestamp: '2026-06-20T10:00:02.000Z',
          ),
        ],
        hasMore: false,
        nextBefore: '2026-06-20T10:00:02.000Z',
        nextAfter: '2026-06-20T10:00:03.000Z',
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));

    expect(find.text('先完成前置检查'), findsOneWidget);
    expect(find.text('最终结论'), findsOneWidget);
    expect(
      tester.getTopLeft(find.text('先完成前置检查')).dy,
      lessThan(tester.getTopLeft(find.text('最终结论')).dy),
    );
  });
}

const _detailAgent = SessionSubagentModel(
  id: 'agent-a',
  name: 'Dewey',
  status: SessionSubagentModel.running,
  threadId: 'child-thread-a',
  updatedAt: '2026-06-20T10:00:00.000Z',
);

GatewayEvent _subagentMessageEvent({
  required String id,
  required String text,
  required String timestamp,
}) {
  return GatewayEvent(
    type: 'session-subagent-output',
    timestamp: timestamp,
    sessionId: 'session-1',
    payload: {
      'sessionId': 'session-1',
      'threadId': 'child-thread-a',
      'agentId': 'agent-a',
      'stream': 'event',
      'format': 'jsonl',
      'eventType': 'item/completed',
      'jsonPayload': {
        'threadId': 'child-thread-a',
        'turnId': 'child-turn-a',
        'item': {
          'type': 'agentMessage',
          'id': id,
          'text': text,
          'phase': 'final_answer',
        },
      },
    },
  );
}

class _FakeSubagentGatewayApi extends GatewayApi {
  @override
  Future<SessionSubagentEventPage> fetchSessionSubagentEventPage(
    AuthConfig config, {
    required String sessionId,
    required String threadId,
    int limit = 120,
    String? before,
    String? after,
  }) async {
    return const SessionSubagentEventPage(
      agent: SessionSubagentModel(
        id: 'agent-a',
        name: 'Dewey',
        status: SessionSubagentModel.completed,
        threadId: 'child-thread-a',
        updatedAt: '2026-06-20T10:00:03.000Z',
      ),
      events: [
        GatewayEvent(
          type: 'session-subagent-output',
          timestamp: '2026-06-20T10:00:03.000Z',
          sessionId: 'session-1',
          payload: {
            'sessionId': 'session-1',
            'threadId': 'child-thread-a',
            'agentId': 'agent-a',
            'stream': 'event',
            'format': 'jsonl',
            'eventType': 'item/completed',
            'jsonPayload': {
              'threadId': 'child-thread-a',
              'turnId': 'child-turn-a',
              'item': {
                'type': 'agentMessage',
                'id': 'child-message-a',
                'text': '检查完成',
                'phase': 'final_answer',
              },
            },
          },
        ),
      ],
      hasMore: false,
      nextBefore: '2026-06-20T10:00:03.000Z',
      nextAfter: '2026-06-20T10:00:03.000Z',
    );
  }
}

class _DeferredSubagentGatewayApi extends GatewayApi {
  final Completer<SessionSubagentEventPage> _completer = Completer();

  void complete(SessionSubagentEventPage page) => _completer.complete(page);

  @override
  Future<SessionSubagentEventPage> fetchSessionSubagentEventPage(
    AuthConfig config, {
    required String sessionId,
    required String threadId,
    int limit = 120,
    String? before,
    String? after,
  }) => _completer.future;
}
