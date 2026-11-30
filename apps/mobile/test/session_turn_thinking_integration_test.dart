import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_render_projection.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_conversation_viewport.dart';

void main() {
  setUp(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  testWidgets('完成轮次折叠执行事件但阶段说明和最终回答可见', (tester) async {
    await tester.pumpWidget(
      _buildTurnView(turn: _completedTurn, expanded: false),
    );

    expect(find.text('用户需求'), findsOneWidget);
    expect(find.text('阶段结论'), findsOneWidget);
    expect(find.text('执行命令 · 1 项 · 6秒'), findsOneWidget);
    expect(find.text('执行命令'), findsNothing);
    expect(find.text('最终回答'), findsOneWidget);
  });

  testWidgets('执行中轮次展示摘要，明细默认收起且可展开', (tester) async {
    await tester.pumpWidget(_buildTurnView(turn: _runningTurn));

    expect(find.text('阶段结论'), findsOneWidget);
    expect(find.text('执行命令 · 1 项 · 6秒'), findsOneWidget);
    expect(find.text('执行命令'), findsNothing);
    expect(find.text('最终回答'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('thinking-process-toggle')));
    await tester.pump();
    expect(find.text('执行命令'), findsOneWidget);
  });

  testWidgets('隐藏首轮用户提示不会破坏过程和最终回答', (tester) async {
    await tester.pumpWidget(
      _buildTurnView(turn: _hiddenUserTurn, expanded: false),
    );

    expect(find.text('用户需求'), findsNothing);
    expect(find.text('阶段结论'), findsOneWidget);
    expect(find.text('执行命令 · 1 项 · 6秒'), findsOneWidget);
    expect(find.text('最终回答'), findsOneWidget);
  });

  testWidgets('多个阶段保持线性顺序并可独立折叠', (tester) async {
    await tester.pumpWidget(
      _buildTurnView(
        turn: _multiStageTurn,
        expandedStageIds: const {'stage-2'},
      ),
    );

    expect(find.text('第一阶段'), findsOneWidget);
    expect(find.text('第一条命令'), findsNothing);
    expect(find.text('第二阶段'), findsOneWidget);
    expect(find.text('第二条命令'), findsOneWidget);
    expect(find.text('执行命令 · 1 项 · 2秒'), findsOneWidget);
    expect(find.text('执行命令 · 1 项 · 4秒'), findsOneWidget);
    expect(find.text('执行命令 · 1 项 · 8秒'), findsNothing);

    final firstStageTop = tester.getTopLeft(find.text('第一阶段')).dy;
    final secondStageTop = tester.getTopLeft(find.text('第二阶段')).dy;
    final secondCommandTop = tester.getTopLeft(find.text('第二条命令')).dy;
    final finalAnswerTop = tester.getTopLeft(find.text('最终回答')).dy;
    expect(firstStageTop, lessThan(secondStageTop));
    expect(secondStageTop, lessThan(secondCommandTop));
    expect(secondCommandTop, lessThan(finalAnswerTop));
  });

  testWidgets('失败状态只显示在最后一个操作阶段并使用阶段耗时', (tester) async {
    await tester.pumpWidget(
      _buildTurnView(turn: _failedMultiStageTurn, expanded: false),
    );

    expect(find.text('执行命令 · 1 项 · 2秒'), findsOneWidget);
    expect(find.text('执行命令 · 1 项 · 失败 · 4秒'), findsOneWidget);
    expect(find.text('执行命令 · 1 项 · 失败 · 8秒'), findsNothing);
  });

  testWidgets('逐轮文件清单位于最终回答后并由会话状态控制展开', (tester) async {
    SessionChangedFileModel? openedFile;

    await tester.pumpWidget(
      _TurnViewHarness(
        turn: _turnWithFiles,
        expanded: false,
        onOpenFile: (file) => openedFile = file,
      ),
    );

    final answerTop = tester.getTopLeft(find.text('最终回答')).dy;
    final filesTop = tester.getTopLeft(find.text('本轮改动 · 8')).dy;
    expect(answerTop, lessThan(filesTop));
    expect(find.byKey(const ValueKey('turn-file-row-5')), findsNothing);

    final fileToggle = find.byKey(const ValueKey('turn-file-toggle'));
    await tester.ensureVisible(fileToggle);
    await tester.pumpAndSettle();
    await tester.tap(fileToggle);
    await tester.pump();
    expect(find.byKey(const ValueKey('turn-file-row-5')), findsOneWidget);

    final firstFile = find.byKey(const ValueKey('turn-file-row-0'));
    await tester.ensureVisible(firstFile);
    await tester.tap(firstFile);
    expect(openedFile?.path, 'lib/file_0.dart');
  });
}

Widget _buildTurnView({
  required SessionConversationTurnEntry turn,
  bool? expanded,
  Set<String> expandedStageIds = const {},
}) {
  return _TurnViewHarness(
    turn: turn,
    expanded: expanded,
    expandedStageIds: expandedStageIds,
  );
}

class _TurnViewHarness extends StatefulWidget {
  const _TurnViewHarness({
    required this.turn,
    this.expanded,
    this.expandedStageIds = const {},
    this.onOpenFile,
  });

  final SessionConversationTurnEntry turn;
  final bool? expanded;
  final Set<String> expandedStageIds;
  final ValueChanged<SessionChangedFileModel>? onOpenFile;

  @override
  State<_TurnViewHarness> createState() => _TurnViewHarnessState();
}

class _TurnViewHarnessState extends State<_TurnViewHarness> {
  final SessionConversationPositionController _controller =
      SessionConversationPositionController();
  late final Set<String> _expandedStageIds = {...widget.expandedStageIds};
  bool _filesExpanded = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final rows = const SessionConversationRenderProjection().project(
      entries: [widget.turn],
      isStageProcessExpanded: (stage) =>
          widget.expanded ?? _expandedStageIds.contains(stage.id),
    );
    return MaterialApp(
      home: Scaffold(
        body: SessionConversationViewport(
          conversationRows: rows,
          canLoadOlderEvents: false,
          loadingOlderEvents: false,
          hasMoreOlderEvents: false,
          hasLoadedOlderEvents: true,
          onLoadOlderEvents: () async {},
          onTopRefresh: () async {},
          positionController: _controller,
          messageListTopPadding: 0,
          onToggleStageProcess: (row) {
            setState(() {
              if (!_expandedStageIds.remove(row.stage.id)) {
                _expandedStageIds.add(row.stage.id);
              }
            });
          },
          isTurnFileListExpanded: (_) => _filesExpanded,
          onToggleTurnFileList: (_) {
            setState(() => _filesExpanded = !_filesExpanded);
          },
          onOpenTurnFile: widget.onOpenFile ?? (_) {},
          onReviewAllFiles: () {},
          gatewayConfig: _config,
          namespaceId: 'space-1',
          sessionId: 'session-1',
          planSnapshot: null,
          planPanelCollapsed: true,
          onTogglePlanCollapsed: () {},
        ),
      ),
    );
  }
}

const _completedTurn = SessionConversationTurnEntry(
  id: 'turn-1',
  userMessage: _userMessage,
  showUserMessage: true,
  stages: [_completedStage],
  finalAnswer: _finalMessage,
  elapsed: Duration(seconds: 8),
  status: SessionConversationTurnStatus.completed,
  isRunning: false,
);

const _runningTurn = SessionConversationTurnEntry(
  id: 'turn-1',
  userMessage: _userMessage,
  showUserMessage: true,
  stages: [_runningStage],
  finalAnswer: null,
  elapsed: Duration(seconds: 8),
  status: SessionConversationTurnStatus.running,
  isRunning: true,
);

const _hiddenUserTurn = SessionConversationTurnEntry(
  id: 'turn-1',
  userMessage: _userMessage,
  showUserMessage: false,
  stages: [_completedStage],
  finalAnswer: _finalMessage,
  elapsed: Duration(seconds: 8),
  status: SessionConversationTurnStatus.completed,
  isRunning: false,
);

const _multiStageTurn = SessionConversationTurnEntry(
  id: 'turn-multi',
  userMessage: _userMessage,
  showUserMessage: true,
  stages: [
    SessionConversationStage(
      id: 'stage-1',
      assistantMessage: _firstStageMessage,
      processMessages: [_firstStageProcess],
      elapsed: Duration(seconds: 2),
      isCurrent: false,
      showsTurnSummary: false,
    ),
    SessionConversationStage(
      id: 'stage-2',
      assistantMessage: _secondStageMessage,
      processMessages: [_secondStageProcess],
      elapsed: Duration(seconds: 4),
      isCurrent: false,
      showsTurnSummary: true,
    ),
  ],
  finalAnswer: _finalMessage,
  elapsed: Duration(seconds: 8),
  status: SessionConversationTurnStatus.completed,
  isRunning: false,
);

const _failedMultiStageTurn = SessionConversationTurnEntry(
  id: 'turn-multi-failed',
  userMessage: _userMessage,
  showUserMessage: true,
  stages: [
    SessionConversationStage(
      id: 'stage-1',
      assistantMessage: _firstStageMessage,
      processMessages: [_firstStageProcess],
      elapsed: Duration(seconds: 2),
      isCurrent: false,
      showsTurnSummary: false,
    ),
    SessionConversationStage(
      id: 'stage-2',
      assistantMessage: _secondStageMessage,
      processMessages: [_secondStageProcess],
      elapsed: Duration(seconds: 4),
      isCurrent: false,
      showsTurnSummary: true,
    ),
  ],
  finalAnswer: null,
  elapsed: Duration(seconds: 8),
  status: SessionConversationTurnStatus.failed,
  isRunning: false,
);

const _turnWithFiles = SessionConversationTurnEntry(
  id: 'turn-files',
  userMessage: _userMessage,
  showUserMessage: true,
  stages: [_completedStage],
  finalAnswer: _finalMessage,
  elapsed: Duration(seconds: 8),
  status: SessionConversationTurnStatus.completed,
  isRunning: false,
  turnFileCount: 8,
  turnFileChanges: SessionTurnFileChangesModel(
    files: [
      SessionChangedFileModel(
        path: 'lib/file_0.dart',
        status: 'modified',
        insertions: 3,
        deletions: 1,
        hasLargeDiff: false,
        summary: '',
        updatedAt: null,
      ),
      SessionChangedFileModel(
        path: 'lib/file_1.dart',
        status: 'added',
        insertions: 2,
        deletions: 0,
        hasLargeDiff: false,
        summary: '',
        updatedAt: null,
      ),
      SessionChangedFileModel(
        path: 'lib/file_2.dart',
        status: 'modified',
        insertions: 2,
        deletions: 1,
        hasLargeDiff: false,
        summary: '',
        updatedAt: null,
      ),
      SessionChangedFileModel(
        path: 'lib/file_3.dart',
        status: 'deleted',
        insertions: 0,
        deletions: 2,
        hasLargeDiff: false,
        summary: '',
        updatedAt: null,
      ),
      SessionChangedFileModel(
        path: 'lib/file_4.dart',
        status: 'renamed',
        insertions: 1,
        deletions: 1,
        hasLargeDiff: false,
        summary: '',
        updatedAt: null,
      ),
      SessionChangedFileModel(
        path: 'lib/file_5.dart',
        status: 'modified',
        insertions: 4,
        deletions: 2,
        hasLargeDiff: false,
        summary: '',
        updatedAt: null,
      ),
    ],
    totalCount: 8,
    truncated: true,
  ),
);

const _completedStage = SessionConversationStage(
  id: 'stage-1',
  assistantMessage: _assistantUpdate,
  processMessages: [_processMessage],
  elapsed: Duration(seconds: 6),
  isCurrent: false,
  showsTurnSummary: true,
);

const _runningStage = SessionConversationStage(
  id: 'stage-1',
  assistantMessage: _assistantUpdate,
  processMessages: [_processMessage],
  elapsed: Duration(seconds: 6),
  isCurrent: true,
  showsTurnSummary: true,
);

const _userMessage = ChatMessageModel(
  id: 'user-1',
  type: 'user',
  text: '用户需求',
  timestamp: '2026-07-25T10:00:00Z',
  isComplete: true,
);

const _assistantUpdate = ChatMessageModel(
  id: 'commentary-1',
  type: 'assistant',
  text: '阶段结论',
  timestamp: '2026-07-25T10:00:02Z',
  isComplete: true,
  assistantPhase: 'commentary',
);

const _processMessage = ChatMessageModel(
  id: 'command-1',
  type: 'command',
  text: '执行命令',
  timestamp: '2026-07-25T10:00:03Z',
  isComplete: true,
);

const _firstStageMessage = ChatMessageModel(
  id: 'commentary-stage-1',
  type: 'assistant',
  text: '第一阶段',
  timestamp: '2026-07-25T10:00:02Z',
  isComplete: true,
  assistantPhase: 'commentary',
);

const _firstStageProcess = ChatMessageModel(
  id: 'command-stage-1',
  type: 'command',
  text: '第一条命令',
  timestamp: '2026-07-25T10:00:03Z',
  isComplete: true,
);

const _secondStageMessage = ChatMessageModel(
  id: 'commentary-stage-2',
  type: 'assistant',
  text: '第二阶段',
  timestamp: '2026-07-25T10:00:04Z',
  isComplete: true,
  assistantPhase: 'commentary',
);

const _secondStageProcess = ChatMessageModel(
  id: 'command-stage-2',
  type: 'command',
  text: '第二条命令',
  timestamp: '2026-07-25T10:00:05Z',
  isComplete: true,
);

const _finalMessage = ChatMessageModel(
  id: 'final-1',
  type: 'assistant',
  text: '最终回答',
  timestamp: '2026-07-25T10:00:08Z',
  isComplete: true,
  assistantPhase: 'final_answer',
);

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);
