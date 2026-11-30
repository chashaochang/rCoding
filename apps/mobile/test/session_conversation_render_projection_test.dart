import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_render_projection.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';
import 'package:remote_vibecoding_mobile/services/session_agent_relationship_projection.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';

void main() {
  const projection = SessionConversationRenderProjection();

  test('后台快照重投影后工具独立显示，折叠过程和后续消息不移动分组', () {
    final bash = _turn.stages.single.processMessages.first.copyWith(
      callId: 'native-bash',
      toolType: 'Bash',
    );
    final messages = [
      _turn.userMessage,
      _turn.stages.single.assistantMessage!,
      bash,
    ];
    final receipt = SessionSubagentModel(
      id: 'task',
      name: 'task',
      status: 'running',
      updatedAt: '',
      parentTurnId: 'turn-a',
      originToolCallId: 'native-bash',
      turnId: 'child',
    );
    List<SessionConversationRenderRow> project(
      List<ChatMessageModel> source,
      List<SessionSubagentModel> agents,
      bool expanded,
    ) => projection.project(
      entries: const SessionConversationTurnGrouper().group(
        messages: source,
        events: const [],
        sessionStatus: 'running',
        now: DateTime.utc(2026, 9, 29),
        displayAgents: agents,
      ),
      isStageProcessExpanded: (_) => expanded,
    );
    expect(
      project(messages, [], false)
          .whereType<SessionConversationMessageRow>()
          .where((row) => row.message.id == bash.id),
      isEmpty,
    );
    final initial = project(messages, [receipt], false);
    final launch = initial
        .whereType<SessionConversationMessageRow>()
        .singleWhere((row) => row.message.id == bash.id);
    expect(launch.message.agentLaunch, isTrue);
    final first = projectAgentRelationships(initial, [receipt]);
    expect(first.unassigned, isEmpty);
    final groupId = first.entries.last.id;
    for (final expanded in [false, true]) {
      final updated = project(
        [
          ...messages,
          _turn.stages.single.processMessages.last.copyWith(
            turnId: 'child-changed',
          ),
          _turn.finalAnswer!,
        ],
        [receipt],
        expanded,
      );
      expect(
        updated
            .whereType<SessionConversationMessageRow>()
            .singleWhere((row) => row.message.id == bash.id)
            .id,
        launch.id,
      );
      final result = projectAgentRelationships(updated, [receipt]);
      final index = result.entries.indexWhere((entry) => entry.id == groupId);
      expect(index, greaterThan(0));
      expect(result.entries[index - 1].id, launch.id);
    }
  });

  test('折叠轮次只生成过程标题，不生成内部过程消息行', () {
    final rows = projection.project(
      entries: [_standalone, _turn],
      isStageProcessExpanded: (_) => false,
    );

    expect(rows.map((row) => row.id), [
      'message:standalone',
      'turn:turn-a:user:user-a',
      'turn:turn-a:stage:stage-a:assistant:commentary-a',
      'turn:turn-a:stage:stage-a:process-header',
      'turn:turn-a:action:action-a',
      'turn:turn-a:final:final-a',
      'turn:turn-a:files',
    ]);
    expect(rows.whereType<SessionConversationProcessMessageRow>(), isEmpty);
    expect(
      rows.whereType<SessionConversationProcessHeaderRow>().single.status,
      SessionConversationTurnStatus.completed,
    );
    final rowIds = rows.map((row) => row.id).toList(growable: false);
    expect(
      rowIds.indexOf('turn:turn-a:files'),
      rowIds.indexOf('turn:turn-a:final:final-a') + 1,
    );
  });

  test('展开轮次把每条过程消息投影成稳定的独立行', () {
    final rows = projection.project(
      entries: [_turn],
      isStageProcessExpanded: (_) => true,
    );

    expect(rows.map((row) => row.id), [
      'turn:turn-a:user:user-a',
      'turn:turn-a:stage:stage-a:assistant:commentary-a',
      'turn:turn-a:stage:stage-a:process-header',
      'turn:turn-a:stage:stage-a:process:command-a',
      'turn:turn-a:stage:stage-a:process:system-a',
      'turn:turn-a:action:action-a',
      'turn:turn-a:final:final-a',
      'turn:turn-a:files',
    ]);
    final processRows = rows
        .whereType<SessionConversationProcessMessageRow>()
        .toList();
    expect(processRows, hasLength(2));
    expect(processRows.first.message.id, 'command-a');
    expect(processRows.first.isFirst, isTrue);
    expect(processRows.first.isLast, isFalse);
    expect(processRows.last.message.id, 'system-a');
    expect(processRows.last.isFirst, isFalse);
    expect(processRows.last.isLast, isTrue);
  });

  test('处理中即使已有文件明细也不生成文件清单行', () {
    final runningTurn = SessionConversationTurnEntry(
      id: _turn.id,
      userMessage: _turn.userMessage,
      showUserMessage: _turn.showUserMessage,
      stages: _turn.stages,
      actionMessages: _turn.actionMessages,
      finalAnswer: null,
      elapsed: _turn.elapsed,
      status: SessionConversationTurnStatus.running,
      isRunning: true,
      turnFileCount: 3,
      turnFileChanges: const SessionTurnFileChangesModel(
        files: [
          SessionChangedFileModel(
            path: 'lib/running.dart',
            status: 'modified',
            insertions: 3,
            deletions: 1,
            hasLargeDiff: false,
            summary: '处理中变更',
            updatedAt: null,
          ),
        ],
        totalCount: 3,
        truncated: true,
      ),
    );

    final rows = projection.project(
      entries: [runningTurn],
      isStageProcessExpanded: (_) => false,
    );

    expect(rows.whereType<SessionConversationTurnFilesRow>(), isEmpty);
  });
}

const _standalone = SessionConversationMessageEntry(
  ChatMessageModel(
    id: 'standalone',
    type: 'system',
    text: '独立事件',
    timestamp: '2026-09-29T00:00:00.000Z',
    isComplete: true,
  ),
);

const _turn = SessionConversationTurnEntry(
  id: 'turn-a',
  userMessage: ChatMessageModel(
    id: 'user-a',
    type: 'user',
    text: '开始任务',
    timestamp: '2026-09-29T00:00:01.000Z',
    isComplete: true,
  ),
  showUserMessage: true,
  stages: [
    SessionConversationStage(
      id: 'stage-a',
      assistantMessage: ChatMessageModel(
        id: 'commentary-a',
        type: 'assistant',
        text: '开始处理',
        timestamp: '2026-09-29T00:00:02.000Z',
        isComplete: true,
        turnId: 'turn-a',
        assistantPhase: 'commentary',
      ),
      processMessages: [
        ChatMessageModel(
          id: 'command-a',
          type: 'command',
          text: '运行测试',
          timestamp: '2026-09-29T00:00:03.000Z',
          isComplete: true,
          turnId: 'turn-a',
        ),
        ChatMessageModel(
          id: 'system-a',
          type: 'system',
          text: '测试结束',
          timestamp: '2026-09-29T00:00:04.000Z',
          isComplete: true,
          turnId: 'turn-a',
        ),
      ],
      elapsed: Duration(seconds: 2),
      isCurrent: false,
      showsTurnSummary: true,
    ),
  ],
  actionMessages: [
    ChatMessageModel(
      id: 'action-a',
      type: 'schedule-draft',
      text: '待确认动作',
      timestamp: '2026-09-29T00:00:05.000Z',
      isComplete: true,
    ),
  ],
  finalAnswer: ChatMessageModel(
    id: 'final-a',
    type: 'assistant',
    text: '任务完成',
    timestamp: '2026-09-29T00:00:06.000Z',
    isComplete: true,
    turnId: 'turn-a',
    assistantPhase: 'final_answer',
  ),
  elapsed: Duration(seconds: 5),
  status: SessionConversationTurnStatus.completed,
  isRunning: false,
  turnFileCount: 2,
  turnFileChanges: SessionTurnFileChangesModel(
    files: [
      SessionChangedFileModel(
        path: 'lib/a.dart',
        status: 'modified',
        insertions: 2,
        deletions: 1,
        hasLargeDiff: false,
        summary: '更新文件',
        updatedAt: null,
      ),
    ],
    totalCount: 2,
    truncated: true,
  ),
);
