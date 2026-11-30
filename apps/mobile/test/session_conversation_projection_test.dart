import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_projection.dart';

void main() {
  test('晚到父调用锚使同revision缓存失效，纯指标变化复用分组', () {
    final projection = SessionConversationProjection();
    const agent = SessionSubagentModel(
      id: 'agent',
      name: '后台任务',
      status: 'running',
      updatedAt: '2026-11-02',
      parentTurnId: 'parent',
      originToolCallId: 'native-call',
    );
    const messages = [
      ChatMessageModel(
        id: 'display-item',
        type: 'tool',
        text: 'Bash',
        timestamp: '2026-11-02',
        isComplete: true,
        turnId: 'parent',
        callId: 'native-call',
      ),
    ];
    List<SessionConversationEntry> project(List<SessionSubagentModel> agents) =>
        projection.project(
          revision: 1,
          messages: messages,
          turnEvents: const [],
          sessionStatus: 'running',
          now: DateTime.utc(2026, 11, 2),
          hiddenMessageIds: const {},
          displayAgents: agents,
        );
    final initial = project(const []);
    final anchored = project(const [agent]);
    expect(identical(initial, anchored), isFalse);
    expect(projection.debugComputationCount, 2);
    expect(
      identical(anchored, project([agent.copyWith(toolCallCount: 9)])),
      isTrue,
    );
    expect(projection.debugComputationCount, 2);
    project([agent.copyWith(originToolCallId: 'other-call')]);
    expect(projection.debugComputationCount, 3);
    expect(messages.single.agentLaunch, isFalse);
  });

  test('相同 revision 和展示上下文复用同一轮次投影', () {
    final projection = SessionConversationProjection();
    const messages = [
      ChatMessageModel(
        id: 'user-1',
        type: 'user',
        text: '问题',
        timestamp: '2026-09-29T00:00:00.000Z',
        isComplete: true,
      ),
      ChatMessageModel(
        id: 'answer-1',
        type: 'assistant',
        text: '回答',
        timestamp: '2026-09-29T00:00:01.000Z',
        isComplete: true,
        turnId: 'turn-1',
        assistantPhase: 'final_answer',
      ),
    ];

    final first = projection.project(
      revision: 1,
      messages: messages,
      turnEvents: const [],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 9, 29),
      hiddenMessageIds: const {},
    );
    final second = projection.project(
      revision: 1,
      messages: messages,
      turnEvents: const [],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 9, 29),
      hiddenMessageIds: const {},
    );

    expect(identical(first, second), isTrue);
    expect(projection.debugComputationCount, 1);
  });

  test('Store revision 变化时才重新计算完整轮次结构', () {
    final projection = SessionConversationProjection();
    const messages = [
      ChatMessageModel(
        id: 'user-1',
        type: 'user',
        text: '问题',
        timestamp: '2026-09-29T00:00:00.000Z',
        isComplete: true,
      ),
    ];

    projection.project(
      revision: 1,
      messages: messages,
      turnEvents: const [],
      sessionStatus: 'running',
      now: DateTime.utc(2026, 9, 29),
      hiddenMessageIds: const {},
    );
    projection.project(
      revision: 2,
      messages: messages,
      turnEvents: const [],
      sessionStatus: 'running',
      now: DateTime.utc(2026, 9, 29),
      hiddenMessageIds: const {},
    );

    expect(projection.debugComputationCount, 2);
  });

  test('now 变化复用投影，运行中轮次带计时起点由展示层实时计算耗时', () {
    const messages = [
      ChatMessageModel(
        id: 'user-1',
        type: 'user',
        text: '问题',
        timestamp: '2026-09-29T00:00:00.000Z',
        isComplete: true,
      ),
      ChatMessageModel(
        id: 'answer-1',
        type: 'assistant',
        text: '回答',
        timestamp: '2026-09-29T00:00:01.000Z',
        isComplete: true,
        turnId: 'turn-1',
        assistantPhase: 'final_answer',
      ),
    ];

    final completed = SessionConversationProjection();
    for (var second = 0; second < 3; second += 1) {
      completed.project(
        revision: 1,
        messages: messages,
        turnEvents: const [],
        sessionStatus: 'completed',
        now: DateTime.utc(2026, 9, 29, 0, 0, second),
        hiddenMessageIds: const {},
      );
    }
    expect(completed.debugComputationCount, 1);

    final running = SessionConversationProjection();
    late List<SessionConversationEntry> entries;
    for (var second = 0; second < 3; second += 1) {
      entries = running.project(
        revision: 1,
        messages: messages.sublist(0, 1),
        turnEvents: const [],
        activeTurnId: 'turn-1',
        sessionStatus: 'running',
        now: DateTime.utc(2026, 9, 29, 0, 0, second),
        hiddenMessageIds: const {},
      );
    }
    expect(running.debugComputationCount, 1);
    final turn = entries.whereType<SessionConversationTurnEntry>().single;
    expect(turn.isRunning, isTrue);
    expect(turn.runningSince, DateTime.utc(2026, 9, 29));
    expect(
      turn.elapsedAt(DateTime.utc(2026, 9, 29, 0, 1, 23)),
      const Duration(minutes: 1, seconds: 23),
    );
  });

  test('运行中耗时超过可信上限时隐藏，时钟回拨时显示 0', () {
    final since = DateTime.utc(2026, 9, 29);
    expect(
      liveElapsedAt(
        null,
        since,
        const Duration(hours: 1),
        since.add(const Duration(hours: 2)),
      ),
      isNull,
    );
    expect(
      liveElapsedAt(
        null,
        since,
        null,
        since.subtract(const Duration(seconds: 5)),
      ),
      Duration.zero,
    );
    expect(
      liveElapsedAt(const Duration(seconds: 9), null, null, since),
      const Duration(seconds: 9),
    );
  });
}
