import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/generated_chat_image.dart';
import 'package:remote_vibecoding_mobile/services/session_image_catalog.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_render_projection.dart';
import 'package:remote_vibecoding_mobile/services/session_sync_scheduler.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_conversation_viewport.dart';
import 'package:remote_vibecoding_mobile/widgets/system_event_card.dart';

void main() {
  for (final withImages in [false, true]) {
    testWidgets('单个超大运行轮次只构建视口附近的过程消息 浮图=$withImages', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = SessionConversationPositionController();
      addTearDown(controller.dispose);
      final feedback = ValueNotifier(SessionSyncFeedback.idle);
      addTearDown(feedback.dispose);
      final turn = _largeRunningTurn(1200);
      final rows = const SessionConversationRenderProjection().project(
        entries: [turn],
        isStageProcessExpanded: (_) => true,
      );
      final stopwatch = Stopwatch()..start();

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SessionConversationViewport(
              conversationRows: rows,
              images: withImages
                  ? [
                      for (var i = 0; i < 2; i++)
                        SessionImageItem(
                          key: '$i',
                          source: '$i.png',
                          label: '',
                          generatedImage: GeneratedChatImageModel(
                            imageId: '$i',
                            sha256: '',
                            mimeType: 'image/png',
                            byteSize: 68,
                            relativePath: '$i.png',
                            historyAvailable: false,
                            base64:
                                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                          ),
                        ),
                    ]
                  : const [],
              canLoadOlderEvents: false,
              loadingOlderEvents: false,
              messageSyncFeedback: feedback,
              hasMoreOlderEvents: false,
              hasLoadedOlderEvents: true,
              onLoadOlderEvents: () async {},
              onTopRefresh: () async {},
              positionController: controller,
              messageListTopPadding: 0,
              onToggleStageProcess: (_) {},
              isTurnFileListExpanded: (_) => false,
              onToggleTurnFileList: (_) {},
              onOpenTurnFile: (_) {},
              onReviewAllFiles: () {},
              gatewayConfig: _config,
              namespaceId: 'performance',
              sessionId: 'session-performance',
              planSnapshot: null,
              planPanelCollapsed: true,
              onTogglePlanCollapsed: () {},
            ),
          ),
        ),
      );
      stopwatch.stop();

      final builtCommandCards = find.byType(SystemEventCard).evaluate().length;
      debugPrint(
        '[performance] withImages=$withImages flat conversation rows=${rows.length}, '
        'builtCommands=$builtCommandCards, '
        'elements=${tester.allElements.length}, '
        'pumpMs=${stopwatch.elapsedMilliseconds}',
      );
      expect(rows.length, greaterThan(1200));
      expect(builtCommandCards, lessThan(50));
      expect(tester.allElements.length, lessThan(5000));
      expect(tester.takeException(), isNull);

      final listElement = tester.element(find.bySubtype<CustomScrollView>());
      final commandElements = find.byType(SystemEventCard).evaluate().toList();
      final feedbackStopwatch = Stopwatch()..start();
      for (var update = 0; update < 120; update++) {
        feedback.value = update.isEven
            ? SessionSyncFeedback.loading
            : SessionSyncFeedback.idle;
        await tester.pump(const Duration(milliseconds: 16));
      }
      feedbackStopwatch.stop();
      expect(
        tester.element(find.bySubtype<CustomScrollView>()),
        same(listElement),
      );
      expect(find.byType(SystemEventCard).evaluate().toList(), commandElements);
      expect(tester.allElements.length, lessThan(5000));
      expect(tester.takeException(), isNull);
      debugPrint(
        '[performance] withImages=$withImages feedbackUpdates=120, rows=${rows.length}, '
        'builtCommands=${commandElements.length}, listReplaced=false, '
        'updateMs=${feedbackStopwatch.elapsedMilliseconds}',
      );
      if (withImages) {
        await tester.drag(
          find.byType(ListWheelScrollView),
          const Offset(0, -92),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 300));
        expect(find.byType(ListWheelScrollView), findsOneWidget);
        expect(
          tester.element(find.bySubtype<CustomScrollView>()),
          same(listElement),
        );
        expect(
          find.byType(SystemEventCard).evaluate().toList(),
          commandElements,
        );
        expect(tester.allElements.length, lessThan(5000));
        expect(tester.takeException(), isNull);
      }
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
}

SessionConversationTurnEntry _largeRunningTurn(int processCount) {
  return SessionConversationTurnEntry(
    id: 'turn-performance',
    userMessage: const ChatMessageModel(
      id: 'user-performance',
      type: 'user',
      text: '执行长任务',
      timestamp: '2026-09-29T00:00:00.000Z',
      isComplete: true,
    ),
    showUserMessage: true,
    stages: [
      SessionConversationStage(
        id: 'stage-performance',
        assistantMessage: const ChatMessageModel(
          id: 'assistant-performance',
          type: 'assistant',
          text: '正在执行长任务',
          timestamp: '2026-09-29T00:00:00.001Z',
          isComplete: false,
          turnId: 'turn-performance',
          assistantPhase: 'commentary',
        ),
        processMessages: [
          for (var index = 0; index < processCount; index += 1)
            ChatMessageModel(
              id: 'command-$index',
              type: 'command',
              text: '执行步骤 $index',
              timestamp: DateTime.utc(
                2026,
                9,
                29,
              ).add(Duration(milliseconds: index + 1)).toIso8601String(),
              isComplete: true,
              turnId: 'turn-performance',
              details: [ChatMessageDetail(title: '输出', body: 'x' * 4000)],
            ),
        ],
        elapsed: const Duration(minutes: 10),
        isCurrent: true,
        showsTurnSummary: true,
      ),
    ],
    finalAnswer: null,
    elapsed: const Duration(minutes: 10),
    status: SessionConversationTurnStatus.running,
    isRunning: true,
  );
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);
