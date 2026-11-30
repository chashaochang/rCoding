import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/session_agent_relationship_projection.dart';

SessionSubagentModel agent(String id, String? parent, [String? origin]) =>
    SessionSubagentModel(
      id: id,
      name: id,
      status: 'running',
      updatedAt: '',
      turnId: 'child-$id',
      parentTurnId: parent,
      originToolCallId: origin,
    );
SessionConversationProcessHeaderRow header(String turn, String stage) =>
    SessionConversationProcessHeaderRow(
      id: 'turn:$turn:stage:$stage:process-header',
      stage: SessionConversationStage(
        id: stage,
        assistantMessage: null,
        processMessages: const [],
        elapsed: null,
        isCurrent: false,
        showsTurnSummary: false,
      ),
      status: SessionConversationTurnStatus.running,
      expanded: false,
    );
SessionConversationMessageRow launch(
  String turn,
  String call, {
  String? id,
  bool agentLaunch = true,
}) => SessionConversationMessageRow(
  id: 'message:${id ?? call}',
  message: ChatMessageModel(
    id: id ?? call,
    type: 'command',
    text: '',
    timestamp: '',
    isComplete: true,
    turnId: turn,
    callId: call,
    agentLaunch: agentLaunch,
  ),
);

void main() {
  test('同轮多个 spawn 合并到首个真实派发，不使用显示 ID 或子 turn 定位', () {
    final rows = [
      header('parent', 'first'),
      launch('parent', 'one', id: 'display-one'),
      launch('parent', 'two'),
      header('parent', 'last'),
    ];
    final result = projectAgentRelationships(rows, [
      agent('a', 'parent', 'one'),
      agent('b', 'parent', 'two'),
      agent('c', 'parent', 'one'),
      agent('bad-item', 'parent', 'display-one'),
      agent('bad-turn', 'child-a', 'one'),
    ]);
    expect(result.entries.map((e) => e.id), [
      rows[0].id,
      rows[1].id,
      'agent-relationships:"parent"',
      rows[2].id,
      rows[3].id,
    ]);
    expect(result.entries[2].agents.map((a) => a.id), ['a', 'b', 'c', 'bad-item']);
    expect(result.unassigned.map((a) => a.id), ['bad-turn']);
  });

  test('legacy 仅挂父轮次首行，不冒充工具；未知来源只留 unassigned', () {
    final rows = [
      header('old', 'first'),
      header('old', 'last'),
      header('new', 's'),
    ];
    final result = projectAgentRelationships(rows, [
      agent('a', 'old'),
      agent('b', 'new'),
      agent('c', null),
      agent('d', 'unloaded'),
      agent('e', 'old', 'missing-launch'),
      agent('f', null, 'origin-without-parent'),
    ]);
    expect(result.entries.map((e) => e.id), [
      rows[0].id,
      'agent-relationships:"old"',
      rows[1].id,
      rows[2].id,
      'agent-relationships:"new"',
    ]);
    expect(result.entries[1].isLegacyTurnGroup, isTrue);
    expect(result.unassigned.map((a) => a.id), unorderedEquals(['c', 'd', 'f']));
  });

  test('legacy 首行是用户消息时无需等待过程标题', () {
    final rows = [
      const SessionConversationMessageRow(
        id: 'turn:parent:user:user',
        message: ChatMessageModel(
          id: 'user',
          type: 'user',
          text: '',
          timestamp: '',
          isComplete: true,
        ),
      ),
      header('parent', 'later'),
    ];
    final result = projectAgentRelationships(rows, [agent('a', 'parent')]);
    expect(result.entries[1].isLegacyTurnGroup, isTrue);
    expect(result.entries.last.sourceIndex, 1);
  });

  test('后续回执、展开、assistant 与子轮次更新不移动任务或改变 group id', () {
    final first = launch('parent', 'spawn', id: 'start');
    final initial = projectAgentRelationships(
      [first],
      [agent('a', 'parent', 'spawn')],
    );
    final later = projectAgentRelationships(
      [
        first,
        launch('parent', 'spawn', id: 'completion'),
        header('parent', 'later'),
        launch('other', 'other'),
      ],
      [agent('a', 'parent', 'spawn').copyWith(status: 'completed')],
    );
    expect(later.entries[1].id, initial.entries[1].id);
    expect(later.entries[1].agents.single.status, 'completed');
    expect(later.entries.where((e) => e.agents.isNotEmpty), hasLength(1));
  });

  test('普通 Bash 即便 callId 相同也不能直接作为发起锚点', () {
    final result = projectAgentRelationships(
      [launch('parent', 'bash', agentLaunch: false)],
      [agent('a', 'parent', 'bash')],
    );
    expect(result.entries, hasLength(1));
    expect(result.unassigned.single.id, 'a');
  });

  for (final count in [25, 200, 201]) {
    test('历史 display $count 项最多展示200，活动20限制不修改', () {
      final result = projectAgentRelationships([
        launch('parent', 'spawn'),
      ], List.generate(count, (i) => agent('$i', 'parent', 'spawn')));
      expect(result.entries.last.agents.length, count > 200 ? 200 : count);
      expect(SessionSubagentSnapshotModel.maxAgents, 20);
    });
  }

  test('结构编码避免调用 ID 分隔符碰撞', () {
    final result = projectAgentRelationships(
      [launch('a:b', 'c'), launch('a', 'b:c')],
      [agent('one', 'a:b', 'c'), agent('two', 'a', 'b:c')],
    );
    expect(result.entries.map((e) => e.id).toSet().length, 4);
    expect(result.unassigned, isEmpty);
  });

  test('1200行和200任务投影性能样本', () {
    final rows = List.generate(1200, (i) => header('t$i', 's$i'));
    final agents = List.generate(200, (i) => agent('$i', 't${i * 6}'));
    final watch = Stopwatch()..start();
    for (var i = 0; i < 100; i++) {
      expect(projectAgentRelationships(rows, agents).entries.length, 1400);
    }
    watch.stop();
    debugPrint(
      '[performance] 1200 rows + 200 agents, 100 projections: ${watch.elapsedMicroseconds}us',
    );
  });
}
