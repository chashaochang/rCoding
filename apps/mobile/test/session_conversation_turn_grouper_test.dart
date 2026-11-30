import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';

void main() {
  const grouper = SessionConversationTurnGrouper();

  test('原生发起调用独立分段，后续消息不并入发起段', () {
    final spawn = _command.copyWith(
      callId: 'native',
      agentLaunch: true,
      turnId: 'turn-1',
    );
    final turn =
        grouper
                .group(
                  messages: [
                    _user,
                    _commentary,
                    spawn,
                    _secondCommand,
                    _secondCommentary,
                  ],
                  events: const [_turnStarted],
                  sessionStatus: 'running',
                  now: DateTime.utc(2026, 7, 25, 10, 0, 10),
                )
                .single
            as SessionConversationTurnEntry;
    expect(turn.stages.map((s) => s.id), [
      _commentary.id,
      spawn.id,
      _secondCommand.id,
      _secondCommentary.id,
    ]);
    expect(turn.stages[1].processMessages, [spawn]);
    expect(turn.stages[1].showsTurnSummary, isFalse);
    expect(turn.stages[2].processMessages, [_secondCommand]);
  });

  test('晚到后台回执只拆精确父轮次与 callId 工具，不改原模型或其他 Bash', () {
    final bash = _command.copyWith(
      callId: 'native-bash',
      toolType: 'Bash',
      turnId: 'turn-1',
    );
    final other = _secondCommand.copyWith(
      callId: 'other-bash',
      toolType: 'Bash',
    );
    SessionConversationTurnEntry project(List<SessionSubagentModel> agents) =>
        grouper
                .group(
                  messages: [_user, _commentary, bash, other],
                  events: const [_turnStarted],
                  sessionStatus: 'running',
                  now: DateTime.utc(2026, 7, 25, 10, 0, 10),
                  displayAgents: agents,
                )
                .single
            as SessionConversationTurnEntry;
    expect(project([]).stages, hasLength(1));
    SessionSubagentModel receipt(String? parent, String? origin) =>
        SessionSubagentModel(
          id: 'task',
          name: 'task',
          status: 'running',
          updatedAt: '',
          turnId: 'child',
          parentTurnId: parent,
          originToolCallId: origin,
        );
    for (final invalid in [
      receipt('wrong', 'native-bash'),
      receipt('turn-1', bash.id),
      receipt('turn-1', null),
      receipt(null, 'native-bash'),
    ]) {
      expect(project([invalid]).stages, hasLength(1));
    }
    final updated = project([receipt('turn-1', 'native-bash')]);
    expect(updated.stages, hasLength(3));
    expect(updated.stages[1].processMessages.single.agentLaunch, isTrue);
    expect(updated.stages[2].processMessages.single.agentLaunch, isFalse);
    expect(bash.agentLaunch, isFalse);
  });

  test('后台发起标记只消费前200条 display，活动20上限不影响历史', () {
    final messages = [
      _user,
      _commentary,
      for (var index = 0; index < 201; index++)
        _command.copyWith(
          id: 'display-$index',
          callId: 'native-$index',
          turnId: 'turn-1',
        ),
    ];
    final agents = List.generate(
      201,
      (index) => SessionSubagentModel(
        id: 'task-$index',
        name: 'task',
        status: 'completed',
        updatedAt: '',
        parentTurnId: 'turn-1',
        originToolCallId: 'native-$index',
      ),
    );
    final turn =
        grouper
                .group(
                  messages: messages,
                  events: const [_turnStarted],
                  sessionStatus: 'running',
                  now: DateTime.utc(2026, 7, 25, 10, 0, 10),
                  displayAgents: agents,
                )
                .single
            as SessionConversationTurnEntry;
    final tools = turn.stages.expand((stage) => stage.processMessages).toList();
    expect(tools.where((message) => message.agentLaunch), hasLength(200));
    expect(tools.last.agentLaunch, isFalse);
    expect(messages.where((message) => message.agentLaunch), isEmpty);
  });

  test('缺 callId 或父轮次的 launch 不拆段，不以显示 ID 兜底', () {
    for (final invalid in [
      _command.copyWith(agentLaunch: true),
      _command.copyWith(agentLaunch: true, callId: 'native', turnId: ''),
    ]) {
      final turn =
          grouper
                  .group(
                    messages: [_user, _commentary, invalid, _secondCommand],
                    events: const [_turnStarted],
                    sessionStatus: 'running',
                    now: DateTime.utc(2026, 7, 25, 10, 0, 10),
                  )
                  .single
              as SessionConversationTurnEntry;
      expect(turn.stages, hasLength(1));
    }
  });

  test('完成轮次按助手说明分段并保持操作顺序', () {
    final entries = grouper.group(
      messages: const [
        _user,
        _commentary,
        _command,
        _secondCommentary,
        _secondCommand,
        _finalAnswer,
      ],
      events: const [_turnStarted, _turnCompleted],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 10),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.id, 'turn-1');
    expect(turn.stages, hasLength(2));
    expect(turn.stages[0].assistantMessage, _commentary);
    expect(turn.stages[0].processMessages, const [_command]);
    expect(turn.stages[0].elapsed, const Duration(seconds: 3));
    expect(turn.stages[0].isCurrent, isFalse);
    expect(turn.stages[0].showsTurnSummary, isFalse);
    expect(turn.stages[1].assistantMessage, _secondCommentary);
    expect(turn.stages[1].processMessages, const [_secondCommand]);
    expect(turn.stages[1].elapsed, const Duration(seconds: 2));
    expect(turn.stages[1].isCurrent, isFalse);
    expect(turn.stages[1].showsTurnSummary, isTrue);
    expect(turn.finalAnswer, _finalAnswer);
    expect(turn.elapsed, const Duration(seconds: 8));
    expect(turn.status, SessionConversationTurnStatus.completed);
    expect(turn.isRunning, isFalse);
  });

  test('执行中轮次使用 started 到 now 的实时耗时', () {
    final entries = grouper.group(
      messages: const [_user, _commentary],
      events: const [_turnStarted],
      activeTurnId: 'turn-1',
      sessionStatus: 'running',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.elapsed, const Duration(seconds: 10));
    expect(turn.isRunning, isTrue);
    expect(turn.status, SessionConversationTurnStatus.running);
    expect(turn.finalAnswer, isNull);
    expect(turn.stages, hasLength(1));
    expect(turn.stages.single.assistantMessage, _commentary);
    expect(turn.stages.single.processMessages, isEmpty);
    expect(turn.stages.single.isCurrent, isTrue);
    expect(turn.stages.single.elapsed, const Duration(seconds: 9));
    // 展示层按时钟计算后续秒数，不必重新分组。
    final later = DateTime.utc(2026, 7, 25, 10, 0, 42);
    expect(turn.elapsedAt(later), const Duration(seconds: 40));
    expect(turn.stages.single.elapsedAt(later), const Duration(seconds: 39));
  });

  test('已完成轮次与已结束阶段不携带计时起点', () {
    final entries = grouper.group(
      messages: const [_user, _commentary],
      events: const [_turnStarted],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.runningSince, isNull);
    expect(turn.stages.every((stage) => stage.runningSince == null), isTrue);
    expect(turn.elapsedAt(DateTime.utc(2026, 7, 25, 11)), turn.elapsed);
  });

  test('旧历史缺少阶段字段时使用最后一条助手消息作为最终回答', () {
    const first = ChatMessageModel(
      id: 'assistant-legacy-1',
      type: 'assistant',
      text: '处理中',
      timestamp: '2026-07-25T10:00:03Z',
      isComplete: true,
      turnId: 'turn-1',
    );
    const last = ChatMessageModel(
      id: 'assistant-legacy-2',
      type: 'assistant',
      text: '处理完成',
      timestamp: '2026-07-25T10:00:09Z',
      isComplete: true,
      turnId: 'turn-1',
    );

    final entries = grouper.group(
      messages: const [_user, first, last],
      events: const [_turnStarted, _turnCompleted],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 10),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.finalAnswer, last);
    expect(turn.stages, hasLength(1));
    expect(turn.stages.single.assistantMessage, first);
    expect(turn.stages.single.processMessages, isEmpty);
  });

  test('缺少 turn 事件时使用轮次消息时间降级计算', () {
    final entries = grouper.group(
      messages: const [_user, _finalAnswer],
      events: const [],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 10),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.elapsed, const Duration(seconds: 8));
    expect(turn.finalAnswer, _finalAnswer);
  });

  test('活动轮次事件窗口缺少 started 时使用会话本轮开始时间', () {
    final entries = grouper.group(
      messages: const [_oldUser, _currentCommentary],
      events: const [],
      activeTurnId: 'turn-current',
      activeTurnStartedAt: DateTime.utc(2026, 7, 25, 10, 0, 2),
      sessionStatus: 'running',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.id, 'turn-current');
    expect(turn.elapsed, const Duration(seconds: 10));
  });

  test('完成轮次缺少 started 时优先使用底层 durationMs', () {
    final entries = grouper.group(
      messages: const [_oldUser, _finalAnswer],
      events: const [_turnCompletedWithDuration],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.elapsed, const Duration(milliseconds: 12345));
  });

  test('不可信的超长消息时间兜底不显示固定 168 小时', () {
    final entries = grouper.group(
      messages: const [_oldUser, _finalAnswer],
      events: const [],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.elapsed, isNull);
  });

  test('只有最终回答时不生成空的思考过程', () {
    final entries = grouper.group(
      messages: const [_user, _finalAnswer],
      events: const [_turnStarted, _turnCompleted],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 10),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.stages, isEmpty);
    expect(turn.hasProcess, isFalse);
  });

  test('完成轮次只有 commentary 时直接展示助手说明', () {
    final entries = grouper.group(
      messages: const [_user, _commentary],
      events: const [_turnStarted, _turnCompleted],
      sessionStatus: 'failed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 10),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.stages, hasLength(1));
    expect(turn.stages.single.assistantMessage, _commentary);
    expect(turn.stages.single.processMessages, isEmpty);
    expect(turn.finalAnswer, isNull);
  });

  test('第一条助手说明前的操作形成无说明阶段', () {
    final entries = grouper.group(
      messages: const [_user, _earlyCommand, _commentary, _finalAnswer],
      events: const [_turnStarted, _turnCompleted],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 10),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.stages, hasLength(2));
    expect(turn.stages[0].assistantMessage, isNull);
    expect(turn.stages[0].processMessages, const [_earlyCommand]);
    expect(turn.stages[0].elapsed, const Duration(seconds: 1));
    expect(turn.stages[1].assistantMessage, _commentary);
    expect(turn.stages[1].processMessages, isEmpty);
    expect(turn.stages[1].elapsed, const Duration(seconds: 5));
    expect(turn.stages[0].showsTurnSummary, isTrue);
    expect(turn.stages[1].showsTurnSummary, isFalse);
  });

  test('隐藏首轮用户提示仍保留为轮次聚合锚点', () {
    final entries = grouper.group(
      messages: const [_user, _commentary, _finalAnswer],
      events: const [_turnStarted, _turnCompleted],
      hiddenMessageIds: const {'user-1'},
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 10),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.showUserMessage, isFalse);
    expect(turn.stages.single.assistantMessage, _commentary);
    expect(turn.stages.single.processMessages, isEmpty);
    expect(turn.finalAnswer, _finalAnswer);
  });

  for (final diffCount in [1, 3]) {
    test('最终回答后同轮 $diffCount 条收尾 Diff 保留回答和文件数', () {
      final diffs = [
        for (var index = 0; index < diffCount; index++)
          _tailDiff('turn-1', index: index),
      ];
      final turn =
          grouper
                  .group(
                    messages: [
                      _user,
                      _finalAnswer,
                      ...diffs,
                      const ChatMessageModel(
                        id: 'finish-tail-diff',
                        type: 'system',
                        text: '已完成',
                        timestamp: '2026-07-25T10:00:12Z',
                        isComplete: true,
                        eventType: 'session-finished',
                      ),
                    ],
                    events: const [_turnStarted, _turnCompleted],
                    sessionStatus: 'completed',
                    now: DateTime.utc(2026, 7, 25, 10, 0, 13),
                    turnFileCounts: const {'turn-1': 4},
                  )
                  .single
              as SessionConversationTurnEntry;

      expect(turn.id, 'turn-1');
      expect(turn.finalAnswer, _finalAnswer);
      expect(turn.turnFileCount, 4);
      expect(
        turn.stages.expand((stage) => stage.processMessages),
        containsAll(diffs),
      );
    });
  }

  for (final diffTurnId in ['turn-other', null]) {
    test('末尾 Diff 轮次 $diffTurnId 不能提升旧最终回答', () {
      final turn =
          grouper
                  .group(
                    messages: [_user, _finalAnswer, _tailDiff(diffTurnId)],
                    events: const [],
                    sessionStatus: 'completed',
                    now: DateTime.utc(2026, 7, 25, 10, 0, 12),
                    turnFileCounts: const {'turn-1': 4},
                  )
                  .single
              as SessionConversationTurnEntry;

      expect(turn.finalAnswer, isNull);
      expect(turn.stages.first.assistantMessage, _finalAnswer);
    });
  }

  test('末尾多条 Diff 轮次冲突不能提升旧最终回答', () {
    final turn =
        grouper
                .group(
                  messages: [
                    _user,
                    _finalAnswer,
                    _tailDiff('turn-other'),
                    _tailDiff('turn-1', index: 1),
                  ],
                  events: const [],
                  sessionStatus: 'completed',
                  now: DateTime.utc(2026, 7, 25, 10, 0, 12),
                )
                .single
            as SessionConversationTurnEntry;

    expect(turn.finalAnswer, isNull);
  });

  test('同轮 Diff 后真正的新处理消息仍阻止提升旧最终回答', () {
    final turn =
        grouper
                .group(
                  messages: [
                    _user,
                    _finalAnswer,
                    _tailDiff('turn-1'),
                    _newTurnCommand.copyWith(turnId: 'turn-1'),
                  ],
                  events: const [],
                  sessionStatus: 'completed',
                  now: DateTime.utc(2026, 7, 25, 10, 0, 12),
                )
                .single
            as SessionConversationTurnEntry;

    expect(turn.finalAnswer, isNull);
  });

  test('中间用户锚点缺失时旧最终回答不移动到新处理过程之后', () {
    final entries = grouper.group(
      messages: const [
        _user,
        _previousFinalAnswer,
        _newTurnCommentary,
        _newTurnCommand,
      ],
      events: const [],
      activeTurnId: 'turn-current',
      sessionStatus: 'running',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.finalAnswer, isNull);
    expect(turn.stages, hasLength(2));
    expect(turn.stages[0].assistantMessage, _previousFinalAnswer);
    expect(turn.stages[1].assistantMessage, _newTurnCommentary);
    expect(turn.stages[1].processMessages, const [_newTurnCommand]);
    expect(turn.stages[1].isCurrent, isTrue);
  });

  test('中间用户锚点缺失时尾部新最终回答仍正常置底', () {
    final entries = grouper.group(
      messages: const [
        _user,
        _previousFinalAnswer,
        _newTurnCommentary,
        _newTurnCommand,
        _newTurnFinalAnswer,
      ],
      events: const [],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.finalAnswer, _newTurnFinalAnswer);
    expect(turn.stages, hasLength(2));
    expect(turn.stages[0].assistantMessage, _previousFinalAnswer);
    expect(turn.stages[1].assistantMessage, _newTurnCommentary);
    expect(turn.stages[1].processMessages, const [_newTurnCommand]);
  });

  test('完成轮次缺少最终回答时使用 turn completed 结束阶段', () {
    final entries = grouper.group(
      messages: const [_user, _commentary, _command],
      events: const [_turnStarted, _turnCompleted],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.finalAnswer, isNull);
    expect(turn.stages.single.elapsed, const Duration(seconds: 7));
  });

  test('阶段消息时间逆序时隐藏阶段耗时', () {
    final entries = grouper.group(
      messages: const [_user, _lateCommand, _commentary, _finalAnswer],
      events: const [_turnStarted, _turnCompleted],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.stages.first.elapsed, isNull);
    expect(turn.stages.last.elapsed, const Duration(seconds: 5));
  });

  test('阶段消息跨度超过七天时隐藏阶段耗时', () {
    final entries = grouper.group(
      messages: const [_oldUser, _oldCommentary, _finalAnswer],
      events: const [],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 7, 25, 10, 0, 12),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.stages.single.elapsed, isNull);
  });

  test('逐轮文件摘要只绑定到相同 turnId', () {
    final entries = grouper.group(
      messages: const [_user, _finalAnswer],
      events: const [_turnStarted, _turnCompleted],
      turnFileCounts: const {'turn-1': 8, 'turn-2': 3},
      turnFileChanges: {'turn-1': _turnFiles('lib/main.dart', totalCount: 8)},
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 9, 29, 8),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.turnFileCount, 8);
    expect(turn.turnFileChanges!.files.single.path, 'lib/main.dart');
  });

  test('缺少详细摘要时保留同轮 count 且不串用其他轮次', () {
    final entries = grouper.group(
      messages: const [_user, _finalAnswer],
      events: const [_turnStarted, _turnCompleted],
      turnFileCounts: const {'turn-1': 4},
      turnFileChanges: {'turn-2': _turnFiles('wrong.dart')},
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 9, 29, 8),
    );

    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.turnFileCount, 4);
    expect(turn.turnFileChanges, isNull);
  });
}

SessionTurnFileChangesModel _turnFiles(String path, {int totalCount = 1}) {
  return SessionTurnFileChangesModel(
    files: [
      SessionChangedFileModel(
        path: path,
        status: 'modified',
        insertions: 1,
        deletions: 0,
        hasLargeDiff: false,
        summary: '',
        updatedAt: null,
      ),
    ],
    totalCount: totalCount,
    truncated: totalCount > 1,
  );
}

ChatMessageModel _tailDiff(String? turnId, {int index = 0}) {
  return ChatMessageModel(
    id: 'tail-diff-$index',
    type: 'command',
    text: '收尾代码变更',
    timestamp: DateTime.utc(2026, 7, 25, 10, 0, 9, index).toIso8601String(),
    isComplete: true,
    eventType: 'turn/diff/updated',
    turnId: turnId,
  );
}

const _user = ChatMessageModel(
  id: 'user-1',
  type: 'user',
  text: '检查功能',
  timestamp: '2026-07-25T10:00:00Z',
  isComplete: true,
);

const _oldUser = ChatMessageModel(
  id: 'user-old',
  type: 'user',
  text: '很早以前的首轮提示',
  timestamp: '2026-07-17T10:00:00Z',
  isComplete: true,
);

const _commentary = ChatMessageModel(
  id: 'assistant-commentary',
  type: 'assistant',
  text: '正在检查文件。',
  timestamp: '2026-07-25T10:00:03Z',
  isComplete: true,
  turnId: 'turn-1',
  assistantPhase: 'commentary',
);

const _currentCommentary = ChatMessageModel(
  id: 'assistant-current-commentary',
  type: 'assistant',
  text: '正在处理当前轮次。',
  timestamp: '2026-07-25T10:00:03Z',
  isComplete: true,
  turnId: 'turn-current',
  assistantPhase: 'commentary',
);

const _oldCommentary = ChatMessageModel(
  id: 'assistant-old-commentary',
  type: 'assistant',
  text: '很早以前的处理阶段。',
  timestamp: '2026-07-17T10:00:03Z',
  isComplete: true,
  turnId: 'turn-1',
  assistantPhase: 'commentary',
);

const _secondCommentary = ChatMessageModel(
  id: 'assistant-commentary-2',
  type: 'assistant',
  text: '继续核对结果。',
  timestamp: '2026-07-25T10:00:06Z',
  isComplete: true,
  turnId: 'turn-1',
  assistantPhase: 'commentary',
);

const _command = ChatMessageModel(
  id: 'command-1',
  type: 'command',
  text: '执行测试',
  timestamp: '2026-07-25T10:00:05Z',
  isComplete: true,
);

const _earlyCommand = ChatMessageModel(
  id: 'command-early',
  type: 'command',
  text: '先执行检查',
  timestamp: '2026-07-25T10:00:02Z',
  isComplete: true,
);

const _lateCommand = ChatMessageModel(
  id: 'command-late',
  type: 'command',
  text: '时间戳逆序的检查',
  timestamp: '2026-07-25T10:00:07Z',
  isComplete: true,
);

const _secondCommand = ChatMessageModel(
  id: 'command-2',
  type: 'command',
  text: '执行第二项测试',
  timestamp: '2026-07-25T10:00:07Z',
  isComplete: true,
);

const _finalAnswer = ChatMessageModel(
  id: 'assistant-final',
  type: 'assistant',
  text: '已经处理完成。',
  timestamp: '2026-07-25T10:00:08Z',
  isComplete: true,
  turnId: 'turn-1',
  assistantPhase: 'final_answer',
);

const _previousFinalAnswer = ChatMessageModel(
  id: 'assistant-previous-final',
  type: 'assistant',
  text: '上一轮已经处理完成。',
  timestamp: '2026-07-25T10:00:04Z',
  isComplete: true,
  turnId: 'turn-previous',
  assistantPhase: 'final_answer',
);

const _newTurnCommentary = ChatMessageModel(
  id: 'assistant-new-turn-commentary',
  type: 'assistant',
  text: '正在处理新一轮任务。',
  timestamp: '2026-07-25T10:00:06Z',
  isComplete: true,
  turnId: 'turn-current',
  assistantPhase: 'commentary',
);

const _newTurnCommand = ChatMessageModel(
  id: 'command-new-turn',
  type: 'command',
  text: '执行新一轮检查',
  timestamp: '2026-07-25T10:00:07Z',
  isComplete: true,
  turnId: 'turn-current',
);

const _newTurnFinalAnswer = ChatMessageModel(
  id: 'assistant-new-turn-final',
  type: 'assistant',
  text: '新一轮已经处理完成。',
  timestamp: '2026-07-25T10:00:08Z',
  isComplete: true,
  turnId: 'turn-current',
  assistantPhase: 'final_answer',
);

const _turnStarted = GatewayEvent(
  type: 'session-output',
  timestamp: '2026-07-25T10:00:02Z',
  payload: {
    'eventType': 'turn/started',
    'jsonPayload': {
      'turn': {'id': 'turn-1', 'status': 'inProgress'},
    },
  },
);

const _turnCompleted = GatewayEvent(
  type: 'session-output',
  timestamp: '2026-07-25T10:00:10Z',
  payload: {
    'eventType': 'turn/completed',
    'jsonPayload': {
      'turn': {'id': 'turn-1', 'status': 'completed'},
    },
  },
);

const _turnCompletedWithDuration = GatewayEvent(
  type: 'session-output',
  timestamp: '2026-07-25T10:00:10Z',
  payload: {
    'eventType': 'turn/completed',
    'jsonPayload': {
      'turn': {'id': 'turn-1', 'status': 'completed', 'durationMs': 12345},
    },
  },
);
