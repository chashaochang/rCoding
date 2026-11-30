import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_render_projection.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_conversation_viewport.dart';

void main() {
  setUp(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  testWidgets('滚动和任务完成后均不显示思考耗时浮层', (tester) async {
    final controller = SessionConversationPositionController();
    final running = ValueNotifier(true);
    addTearDown(controller.dispose);
    addTearDown(running.dispose);

    await tester.pumpWidget(
      ValueListenableBuilder<bool>(
        valueListenable: running,
        builder: (context, isRunning, _) => _buildViewport(
          controller: controller,
          turn: isRunning ? _runningTurn() : _completedTurn(),
        ),
      ),
    );

    controller.scrollToTop();
    await tester.pumpAndSettle();
    expect(find.text('执行命令 · 18 项 · 1分23秒'), findsOneWidget);
    expect(find.byKey(const ValueKey('thinking-timer-floating')), findsNothing);

    await tester.drag(
      find.bySubtype<CustomScrollView>(),
      const Offset(0, -900),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();

    expect(find.byKey(const ValueKey('thinking-timer-floating')), findsNothing);

    running.value = false;
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('thinking-timer-floating')), findsNothing);
    controller.scrollToTop();
    await tester.pumpAndSettle();
    expect(find.text('执行命令 · 18 项 · 1分24秒'), findsOneWidget);
  });

  testWidgets('运行中阶段标题跟随时钟刷新，视口本身不随秒重建', (tester) async {
    final controller = SessionConversationPositionController();
    final startedAt = DateTime.utc(2026, 7, 25, 10);
    final clock = ValueNotifier(startedAt.add(const Duration(seconds: 83)));
    addTearDown(controller.dispose);
    addTearDown(clock.dispose);
    var viewportBuilds = 0;

    await tester.pumpWidget(
      _buildViewport(
        controller: controller,
        turn: _runningTurn(runningSince: startedAt),
        clock: clock,
        onBuild: () => viewportBuilds += 1,
      ),
    );
    controller.scrollToTop();
    await tester.pumpAndSettle();
    expect(find.text('执行命令 · 18 项 · 1分23秒'), findsOneWidget);
    final buildsBefore = viewportBuilds;

    clock.value = startedAt.add(const Duration(seconds: 84));
    await tester.pump();
    expect(find.text('执行命令 · 18 项 · 1分24秒'), findsOneWidget);
    clock.value = startedAt.add(const Duration(seconds: 85));
    await tester.pump();
    expect(find.text('执行命令 · 18 项 · 1分25秒'), findsOneWidget);
    expect(viewportBuilds, buildsBefore);
  });
}

Widget _buildViewport({
  required SessionConversationPositionController controller,
  required SessionConversationTurnEntry turn,
  ValueListenable<DateTime>? clock,
  VoidCallback? onBuild,
}) {
  final rows = const SessionConversationRenderProjection().project(
    entries: [turn],
    isStageProcessExpanded: (_) => true,
  );
  return MaterialApp(
    home: Scaffold(
      body: SizedBox(
        height: 420,
        child: _BuildCounter(
          onBuild: onBuild,
          child: SessionConversationViewport(
            elapsedClock: clock,
            conversationRows: rows,
            canLoadOlderEvents: false,
            loadingOlderEvents: false,
            hasMoreOlderEvents: false,
            hasLoadedOlderEvents: true,
            onLoadOlderEvents: () async {},
            onTopRefresh: () async {},
            positionController: controller,
            messageListTopPadding: 12,
            onToggleStageProcess: (_) {},
            isTurnFileListExpanded: (_) => false,
            onToggleTurnFileList: (_) {},
            onOpenTurnFile: (_) {},
            onReviewAllFiles: () {},
            gatewayConfig: _config,
            namespaceId: 'space-1',
            sessionId: 'session-1',
            planSnapshot: null,
            planPanelCollapsed: true,
            onTogglePlanCollapsed: () {},
          ),
        ),
      ),
    ),
  );
}

class _BuildCounter extends StatelessWidget {
  const _BuildCounter({required this.child, this.onBuild});

  final Widget child;
  final VoidCallback? onBuild;

  @override
  Widget build(BuildContext context) {
    onBuild?.call();
    return child;
  }
}

SessionConversationTurnEntry _runningTurn({DateTime? runningSince}) {
  return SessionConversationTurnEntry(
    id: 'turn-1',
    userMessage: _userMessage,
    showUserMessage: true,
    stages: [
      SessionConversationStage(
        id: 'command-0',
        assistantMessage: null,
        processMessages: _processMessages,
        elapsed: const Duration(seconds: 83),
        isCurrent: true,
        showsTurnSummary: true,
        runningSince: runningSince,
      ),
    ],
    finalAnswer: null,
    elapsed: const Duration(seconds: 83),
    status: SessionConversationTurnStatus.running,
    isRunning: true,
  );
}

SessionConversationTurnEntry _completedTurn() {
  return SessionConversationTurnEntry(
    id: 'turn-1',
    userMessage: _userMessage,
    showUserMessage: true,
    stages: [
      SessionConversationStage(
        id: 'command-0',
        assistantMessage: null,
        processMessages: _processMessages,
        elapsed: const Duration(seconds: 84),
        isCurrent: false,
        showsTurnSummary: true,
      ),
    ],
    finalAnswer: const ChatMessageModel(
      id: 'final-1',
      type: 'assistant',
      text: '处理完成',
      timestamp: '2026-07-25T10:01:24Z',
      isComplete: true,
      assistantPhase: 'final_answer',
    ),
    elapsed: const Duration(seconds: 84),
    status: SessionConversationTurnStatus.completed,
    isRunning: false,
  );
}

final _processMessages = List<ChatMessageModel>.generate(
  18,
  (index) => ChatMessageModel(
    id: 'command-$index',
    type: 'command',
    text: '正在检查第 ${index + 1} 组文件，并整理相关结果。',
    timestamp: '2026-07-25T10:00:${index.toString().padLeft(2, '0')}Z',
    isComplete: true,
    turnId: 'turn-1',
  ),
);

const _userMessage = ChatMessageModel(
  id: 'user-1',
  type: 'user',
  text: '检查项目',
  timestamp: '2026-07-25T10:00:00Z',
  isComplete: true,
  turnId: 'turn-1',
);

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);
