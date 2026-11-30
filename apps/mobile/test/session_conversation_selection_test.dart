import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_entry_key.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_conversation_viewport.dart';

void main() {
  for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
    for (final type in ['assistant', 'user']) {
      for (final tapOnly in [true, false]) {
        for (final readingHistory in [false, true]) {
          testWidgets(
            '${tapOnly ? '单击' : '长按选择与复制'}${readingHistory ? '历史' : '最新'}正文不移走阅读位置 ${platform.name} $type',
            (tester) async {
              final harness = _Harness(platform: platform, type: type);
              addTearDown(harness.controller.dispose);
              String? copiedText;
              tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
                SystemChannels.platform,
                (call) async {
                  if (call.method == 'Clipboard.setData') {
                    copiedText = (call.arguments as Map)['text'] as String;
                  }
                  return null;
                },
              );
              addTearDown(
                () => tester.binding.defaultBinaryMessenger
                    .setMockMethodCallHandler(SystemChannels.platform, null),
              );
              await _pump(tester, harness);
              if (readingHistory) {
                await tester.drag(
                  find.byType(SessionConversationViewport),
                  const Offset(0, 360),
                );
                await tester.pumpAndSettle();
              }
              expect(harness.controller.followingLatest, !readingHistory);
              final target = _visibleText(tester);
              final before = harness.controller.scrollController.offset;
              final textTop = tester.getTopLeft(target.finder).dy;

              if (tapOnly) {
                await tester.tapAt(target.point);
              } else {
                await tester.longPressAt(target.point);
              }
              await tester.pumpAndSettle();

              final selection = target.state.textEditingValue.selection;
              expect(selection.isValid, isTrue);
              expect(selection.isCollapsed, tapOnly);
              expect(
                harness.controller.scrollController.offset,
                closeTo(before, 1),
              );
              expect(tester.getTopLeft(target.finder).dy, closeTo(textTop, 1));
              expect(harness.controller.followingLatest, !readingHistory);
              if (!tapOnly) {
                final expected = selection.textInside(
                  target.state.textEditingValue.text,
                );
                expect(find.text('Copy'), findsOneWidget);
                await tester.tap(find.text('Copy'));
                await tester.pumpAndSettle();
                expect(copiedText, expected);
              }
              expect(
                harness.controller.scrollController.offset,
                closeTo(before, 1),
              );
              debugPrint(
                '[selection-scroll] platform=${platform.name} type=$type '
                'gesture=${tapOnly ? 'tap' : 'longPressCopy'} '
                'history=$readingHistory '
                'delta=${harness.controller.scrollController.offset - before}',
              );
              expect(tester.takeException(), isNull);
              await tester.pumpWidget(const SizedBox.shrink());
            },
          );
        }
      }
    }
  }

  testWidgets('选区拖到可视区域外时仍可滚动显示目标', (tester) async {
    final harness = _Harness();
    addTearDown(harness.controller.dispose);
    await _pump(tester, harness);
    await tester.drag(
      find.byType(SessionConversationViewport),
      const Offset(0, 360),
    );
    await tester.pumpAndSettle();
    final target = _visibleText(tester, overflowingBottom: true);
    await tester.longPressAt(target.point);
    await tester.pumpAndSettle();
    final before = harness.controller.scrollController.offset;
    // 原生选择手柄通过 bringIntoView 请求显示新端点，不能全局关掉隐式滚动。
    final endpoint = TextPosition(
      offset: target.state.textEditingValue.text.length,
    );
    final editable = target.state.renderEditable;
    final viewport = tester.getRect(find.byType(SessionConversationViewport));
    final caretBefore = editable.localToGlobal(
      editable.getLocalRectForCaret(endpoint).center,
    );
    expect(caretBefore.dy, greaterThan(viewport.bottom));
    target.state.bringIntoView(endpoint);
    await tester.pumpAndSettle();
    final caretAfter = editable.localToGlobal(
      editable.getLocalRectForCaret(endpoint).center,
    );
    expect(harness.controller.scrollController.offset, greaterThan(before));
    expect(caretAfter.dy, inInclusiveRange(viewport.top, viewport.bottom));
    expect(harness.controller.followingLatest, isFalse);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('选区定位修正后搜索仍按指定位置显示目标', (tester) async {
    final harness = _Harness();
    addTearDown(harness.controller.dispose);
    await _pump(tester, harness);
    await tester.drag(
      find.byType(SessionConversationViewport),
      const Offset(0, 360),
    );
    await tester.pumpAndSettle();
    final viewport = tester.getRect(find.byType(SessionConversationViewport));
    final target = harness.keys.firstWhere((key) {
      final render = key.currentContext?.findRenderObject();
      if (render is! RenderBox || !render.attached) return false;
      final rect = render.localToGlobal(Offset.zero) & render.size;
      return rect.top < viewport.bottom - 150 &&
          rect.bottom > viewport.top + 150;
    });
    harness.controller.revealSearchResult(target);
    await tester.pumpAndSettle();
    final rect = tester.getRect(find.byKey(target));
    expect(
      rect.top,
      closeTo(viewport.top + (viewport.height - rect.height) * .18, 1),
    );
    expect(harness.controller.followingLatest, isFalse);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}

({Finder finder, EditableTextState state, Offset point}) _visibleText(
  WidgetTester tester, {
  bool overflowingBottom = false,
}) {
  final viewport = tester.getRect(find.byType(SessionConversationViewport));
  final safeMargin = overflowingBottom ? 30.0 : 170.0;
  final element = find.byType(EditableText).evaluate().firstWhere((element) {
    final render = element.findRenderObject() as RenderBox;
    final rect = render.localToGlobal(Offset.zero) & render.size;
    if (overflowingBottom) {
      return rect.top < viewport.bottom - safeMargin &&
          rect.bottom > viewport.bottom;
    }
    // 确保目标文本框在安全可视区（避开顶部/底部弹出菜单边界）内有足够可点击高度，
    // 避免行高调整后命中点落到文本框外侧。
    final visibleTop = math.max(rect.top + 8, viewport.top + safeMargin);
    final visibleBottom = math.min(
      rect.bottom - 8,
      viewport.bottom - safeMargin,
    );
    return visibleBottom - visibleTop >= 24;
  });
  final finder = find.byElementPredicate((candidate) => candidate == element);
  final rect = tester.getRect(finder);
  final minY = math.max(rect.top + 8, viewport.top + safeMargin);
  final maxY = math.min(rect.bottom - 8, viewport.bottom - safeMargin);
  return (
    finder: finder,
    state: tester.state<EditableTextState>(finder),
    point: Offset(rect.left + 40, (rect.top + 30).clamp(minY, maxY)),
  );
}

class _Harness {
  _Harness({this.platform = TargetPlatform.android, String type = 'assistant'})
    : rows = [
        for (var i = 0; i < 40; i++)
          SessionConversationMessageRow(
            id: 'message-$i',
            message: ChatMessageModel(
              id: 'message-$i',
              type: type,
              text:
                  'Message $i selection target.\n'
                  '${List.filled(18, '选择文字后保持当前阅读位置。').join('\n')}',
              timestamp: '2026-10-17T07:30:00Z',
              isComplete: true,
            ),
          ),
      ];

  final TargetPlatform platform;
  final controller = SessionConversationPositionController();
  final List<SessionConversationRenderRow> rows;
  late final keys = [
    for (final row in rows) HistoryConversationEntryKey('selection', row.id),
  ];
}

Future<void> _pump(WidgetTester tester, _Harness harness) async {
  tester.view.physicalSize = const Size(390, 700);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    MaterialApp(
      theme: ThemeData(platform: harness.platform),
      home: Scaffold(
        body: SessionConversationViewport(
          conversationRows: harness.rows,
          conversationEntryKeys: harness.keys,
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
          sessionId: 'selection',
          planSnapshot: null,
          planPanelCollapsed: true,
          onTogglePlanCollapsed: () {},
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}
