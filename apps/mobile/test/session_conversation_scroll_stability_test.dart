import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_entry_key.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_conversation_viewport.dart';

void main() {
  testWidgets('首批流水首帧直接显示最新消息，不经过透明正文', (tester) async {
    final harness = _ConversationHarness(_rows(0, 80));
    addTearDown(harness.controller.dispose);
    harness.controller.followInitialContent();
    await _pump(tester, harness);

    final latest = find.byKey(harness.keyFor('message-79'));
    expect(latest, findsOneWidget);
    expect(_paintedOpacity(tester.element(latest)), 1);
    final viewport = tester.getRect(find.byType(SessionConversationViewport));
    expect(tester.getRect(latest).bottom, closeTo(viewport.bottom - 24, 1));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('不等高历史前插从第一绘制帧开始保持原消息位置', (tester) async {
    final harness = _ConversationHarness(_rows(60, 100));
    addTearDown(harness.controller.dispose);
    await _pump(tester, harness);
    await tester.pumpAndSettle();
    harness.controller.pauseForUserReading();
    final position = harness.controller.scrollController.position;
    position.jumpTo(position.minScrollExtent + 180);
    await tester.pumpAndSettle();
    final anchor = harness.firstVisible(tester);
    final before = tester.getTopLeft(find.byKey(anchor)).dy;

    harness.replaceRows(_rows(0, 100));
    var maxDrift = 0.0;
    for (var frame = 0; frame < 12; frame++) {
      await tester.pump(const Duration(milliseconds: 16));
      expect(find.byKey(anchor), findsOneWidget, reason: '第 $frame 帧丢失阅读锚点');
      final drift = (tester.getTopLeft(find.byKey(anchor)).dy - before).abs();
      if (drift > maxDrift) maxDrift = drift;
      expect(drift, lessThanOrEqualTo(1), reason: '第 $frame 帧发生历史加载跳动');
    }
    debugPrint('[scroll-stability] prepend frames=12 maxDrift=$maxDrift');
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('阅读过程中追加消息和正文增长均保持可见锚点', (tester) async {
    final harness = _ConversationHarness(_rows(0, 80));
    addTearDown(harness.controller.dispose);
    harness.controller.followInitialContent();
    await _pump(tester, harness);
    await tester.pumpAndSettle();
    final scrollable = find
        .descendant(
          of: find.byType(SessionConversationViewport),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.drag(scrollable, const Offset(0, 260));
    await tester.pumpAndSettle();
    expect(harness.controller.followingLatest, isFalse);
    final anchor = harness.firstVisible(tester);
    final before = tester.getTopLeft(find.byKey(anchor)).dy;

    for (var update = 0; update < 8; update++) {
      harness.replaceRows(_rows(0, 81 + update, tailLines: 20 + update * 5));
      harness.controller.handleConversationChanged(loadingOlder: false);
      await tester.pump(const Duration(milliseconds: 16));
      expect(find.byKey(anchor), findsOneWidget);
      expect(tester.getTopLeft(find.byKey(anchor)).dy, closeTo(before, 1));
    }
    expect(harness.controller.followingLatest, isFalse);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('手指拖动期间前插与追加不抵消用户位移', (tester) async {
    final harness = _ConversationHarness(_rows(40, 80));
    addTearDown(harness.controller.dispose);
    await _pump(tester, harness);
    final viewport = find.byType(SessionConversationViewport);
    final gesture = await tester.startGesture(tester.getCenter(viewport));
    await gesture.moveBy(const Offset(0, 100));
    await tester.pump();
    for (var step = 0; step < 8; step++) {
      final anchor = harness.firstVisible(tester);
      final before = tester.getTopLeft(find.byKey(anchor)).dy;
      harness.replaceRows(_rows(35 - step * 5, 81 + step));
      await tester.pump(const Duration(milliseconds: 16));
      expect(tester.getTopLeft(find.byKey(anchor)).dy, closeTo(before, 1));
      await gesture.moveBy(const Offset(0, 20));
      await tester.pump(const Duration(milliseconds: 16));
      expect(tester.getTopLeft(find.byKey(anchor)).dy, closeTo(before + 20, 1));
    }
    await gesture.up();
    await tester.pumpAndSettle();
    expect(harness.controller.followingLatest, isFalse);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
    testWidgets('惯性滚动期间新页到达不反向跳动或中断速度 ${platform.name}', (tester) async {
      final harness = _ConversationHarness(_rows(40, 100), platform: platform);
      addTearDown(harness.controller.dispose);
      await _pump(tester, harness);
      await tester.fling(
        find.byType(SessionConversationViewport),
        const Offset(0, 160),
        800,
      );
      await tester.pump(const Duration(milliseconds: 16));
      var movedFrames = 0;
      for (var frame = 0; frame < 8; frame++) {
        final anchor = harness.firstVisible(tester);
        final before = tester.getTopLeft(find.byKey(anchor)).dy;
        harness.replaceRows(_rows(35 - frame * 5, 101 + frame));
        await tester.pump(const Duration(milliseconds: 16));
        final delta = tester.getTopLeft(find.byKey(anchor)).dy - before;
        expect(delta, inInclusiveRange(-0.5, 30), reason: '第 $frame 帧惯性位移异常');
        if (delta > 0.5) movedFrames++;
      }
      expect(movedFrames, greaterThan(3), reason: '数据更新不能停止仍在运行的惯性滚动');
      await tester.pumpAndSettle();
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }

  testWidgets('阅读时视口缩放保持消息位置，点击最新与新数据同帧仍可到达末尾', (tester) async {
    final harness = _ConversationHarness(_rows(0, 80));
    addTearDown(harness.controller.dispose);
    await _pump(tester, harness);
    await tester.drag(
      find.byType(SessionConversationViewport),
      const Offset(0, 240),
    );
    await tester.pumpAndSettle();
    final anchor = harness.firstVisible(tester);
    final top = tester.getTopLeft(find.byKey(anchor)).dy;
    for (final height in [500.0, 620.0, 450.0, 700.0]) {
      tester.view.physicalSize = Size(390, height);
      await tester.pump();
      expect(tester.getTopLeft(find.byKey(anchor)).dy, closeTo(top, 1));
      expect(tester.takeException(), isNull);
    }
    harness.replaceRows(_rows(0, 100));
    harness.controller.scrollToLatest();
    await tester.pump();
    final latest = find.byKey(harness.keyFor('message-99'));
    expect(latest, findsOneWidget);
    expect(tester.getRect(latest).bottom, closeTo(676, 1));
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('短流水过渡到长流水仍在第一帧显示末尾', (tester) async {
    final harness = _ConversationHarness(_rows(0, 1));
    addTearDown(harness.controller.dispose);
    await _pump(tester, harness);
    harness.replaceRows(_rows(0, 100));
    await tester.pump();
    expect(
      tester.getRect(find.byKey(harness.keyFor('message-99'))).bottom,
      closeTo(676, 1),
    );
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}

double _paintedOpacity(Element element) {
  var opacity = 1.0;
  element.visitAncestorElements((ancestor) {
    final render = ancestor.renderObject;
    if (render is RenderOpacity) opacity *= render.opacity;
    if (render is RenderAnimatedOpacity) opacity *= render.opacity.value;
    return true;
  });
  return opacity;
}

List<SessionConversationRenderRow> _rows(
  int start,
  int end, {
  int? tailLines,
}) => [
  for (var index = start; index < end; index++)
    SessionConversationMessageRow(
      id: 'message-$index',
      message: ChatMessageModel(
        id: 'message-$index',
        type: 'assistant',
        text: tailLines != null && index == end - 1
            ? '消息 $index\n${List.filled(tailLines, '正在追加的输出。').join('\n')}'
            : index % 3 == 0
            ? '消息 $index\n${List.filled(18, '长短混排的历史消息。').join('\n')}'
            : '消息 $index',
        timestamp: '2026-10-15T01:00:00.000Z',
        isComplete: true,
      ),
    ),
];

class _ConversationHarness {
  _ConversationHarness(this.rows, {this.platform = TargetPlatform.android});

  final TargetPlatform platform;

  final controller = SessionConversationPositionController();
  final keys = <String, HistoryConversationEntryKey>{};
  List<SessionConversationRenderRow> rows;
  late StateSetter rebuild;

  HistoryConversationEntryKey keyFor(String id) => keys.putIfAbsent(
    id,
    () => HistoryConversationEntryKey('scroll-stability', id),
  );

  void replaceRows(List<SessionConversationRenderRow> next) {
    rebuild(() => rows = next);
  }

  HistoryConversationEntryKey firstVisible(WidgetTester tester) {
    final viewport = tester.getRect(find.byType(SessionConversationViewport));
    for (final row in rows) {
      final key = keyFor(row.id);
      final render = key.currentContext?.findRenderObject();
      if (render is RenderBox && render.attached && render.hasSize) {
        final rect = render.localToGlobal(Offset.zero) & render.size;
        if (rect.bottom > viewport.top + 1 && rect.top < viewport.bottom - 1) {
          return key;
        }
      }
    }
    throw StateError('没有可见消息');
  }
}

Future<void> _pump(WidgetTester tester, _ConversationHarness harness) async {
  tester.view.physicalSize = const Size(390, 700);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    MaterialApp(
      theme: ThemeData(platform: harness.platform),
      home: Scaffold(
        body: StatefulBuilder(
          builder: (context, setState) {
            harness.rebuild = setState;
            return SessionConversationViewport(
              conversationRows: harness.rows,
              conversationEntryKeys: [
                for (final row in harness.rows) harness.keyFor(row.id),
              ],
              canLoadOlderEvents: true,
              loadingOlderEvents: false,
              hasMoreOlderEvents: true,
              hasLoadedOlderEvents: false,
              onLoadOlderEvents: () async {},
              onTopRefresh: () async {},
              positionController: harness.controller,
              messageListTopPadding: 0,
              onToggleStageProcess: (_) {},
              isTurnFileListExpanded: (_) => false,
              onToggleTurnFileList: (_) {},
              onOpenTurnFile: (_) {},
              onReviewAllFiles: () {},
              gatewayConfig: const AuthConfig(
                baseUrl: 'http://127.0.0.1:8787',
                username: 'test',
                token: 'test-token',
              ),
              namespaceId: 'test',
              sessionId: 'scroll-stability',
              planSnapshot: null,
              planPanelCollapsed: true,
              onTogglePlanCollapsed: () {},
            );
          },
        ),
      ),
    ),
  );
}
