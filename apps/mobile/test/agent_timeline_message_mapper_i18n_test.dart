import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';

void main() {
  const mapper = AgentTimelineMessageMapper();

  test('Timeline 回填同条事件正文保持原位置和明确的过程阶段', () {
    const message = ChatMessageModel(
      id: 'commentary-stable',
      type: 'assistant',
      text: '过程说明',
      timestamp: '2026-10-01T09:00:01Z',
      isComplete: true,
      turnId: 'turn-stable',
      eventType: 'item/completed',
      assistantPhase: 'commentary',
    );
    final merged = mapper.mergeTimelineItems(
      const [message],
      const [
        AgentTimelineItem(
          itemId: 'commentary-stable',
          sessionId: 'session-1',
          kind: 'assistant-message',
          createdAt: '2026-10-01T09:00:01Z',
          updatedAt: '2026-10-01T09:00:09Z',
          turnId: 'turn-stable',
          text: '过程说明',
          status: 'completed',
        ),
      ],
    );
    expect(merged.single, same(message));
    expect(merged.single.timestamp, message.timestamp);
    expect(merged.single.assistantPhase, 'commentary');
  });

  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  test('Timeline 工具失败更新保留结构化状态，不伪造显式错误标记', () {
    AgentTimelineItem tool(String status) => AgentTimelineItem(
      itemId: 'tool-error',
      sessionId: 'session-1',
      kind: 'tool-call',
      createdAt: '2026-10-01T09:00:01Z',
      updatedAt: '2026-10-01T09:00:09Z',
      status: status,
      detail: const {'type': 'shell', 'command': 'npm test'},
    );
    final messages = mapper.mergeTimelineItems(
      mapper.mapTimelineItems([tool('streaming')]),
      [tool('failed')],
    );
    expect(messages.single.tag, isNull);
    expect(messages.single.eventStatus, 'failed');
    expect(messages.single.isComplete, isTrue);
    expect(messages.single.timestamp, '2026-10-01T09:00:01Z');
  });

  test('英文时间线翻译产品摘要并保留命令、路径和输出原文', () {
    AppText.setLocalePreset(AppLocalePreset.en);
    final messages = mapper.mapTimelineItems(const [
      AgentTimelineItem(
        itemId: 'reasoning-1',
        sessionId: 'session-1',
        kind: 'reasoning',
        createdAt: '2026-09-14T00:00:00Z',
        status: 'streaming',
        text: '原始思考内容',
      ),
      AgentTimelineItem(
        itemId: 'tool-1',
        sessionId: 'session-1',
        kind: 'tool-call',
        createdAt: '2026-09-14T00:00:01Z',
        status: 'completed',
        detail: {
          'type': 'shell',
          'command': 'npm test',
          'output': '12 tests passed',
        },
      ),
      AgentTimelineItem(
        itemId: 'tool-2',
        sessionId: 'session-1',
        kind: 'tool-call',
        createdAt: '2026-09-14T00:00:02Z',
        status: 'completed',
        detail: {'type': 'read', 'path': '/data/project/AGENTS.md'},
      ),
    ]);

    expect(messages[0].text, 'Reasoning...');
    expect(messages[0].details?.single.title, 'Reasoning details');
    expect(messages[0].details?.single.body, '原始思考内容');
    expect(messages[1].text, 'Run command: npm test');
    expect(messages[1].details?.map((detail) => detail.title), [
      'Command',
      'Output',
    ]);
    expect(messages[1].details?.last.body, '12 tests passed');
    expect(messages[2].text, 'Read file: AGENTS.md');
    expect(messages[2].details?.single.title, 'Path');
    expect(messages[2].details?.single.body, '/data/project/AGENTS.md');
  });

  test('中文时间线保持现有产品摘要', () {
    AppText.setLocalePreset(AppLocalePreset.zh);
    final message = mapper.mapTimelineItems(const [
      AgentTimelineItem(
        itemId: 'tool-1',
        sessionId: 'session-1',
        kind: 'tool-call',
        createdAt: '2026-09-14T00:00:00Z',
        status: 'completed',
        detail: {'type': 'shell', 'command': 'npm test'},
      ),
    ]).single;

    expect(message.text, '执行命令: npm test');
    expect(message.details?.single.title, '命令');
  });

  test('实时时间线按 itemId 替换旧消息并保持时间排序', () {
    final existing = mapper.mapTimelineItems(const [
      AgentTimelineItem(
        itemId: 'assistant-1',
        sessionId: 'session-1',
        kind: 'assistant-message',
        createdAt: '2026-09-16T00:00:01Z',
        status: 'streaming',
        text: '生成中',
      ),
      AgentTimelineItem(
        itemId: 'notification-1',
        sessionId: 'session-1',
        kind: 'notification',
        createdAt: '2026-09-16T00:00:03Z',
        message: '后续通知',
      ),
    ]);

    final merged = mapper.mergeTimelineItems(existing, const [
      AgentTimelineItem(
        itemId: 'assistant-1',
        sessionId: 'session-1',
        kind: 'assistant-message',
        createdAt: '2026-09-16T00:00:01Z',
        updatedAt: '2026-09-16T00:00:02Z',
        status: 'completed',
        text: '最终回答',
      ),
    ]);

    expect(merged, hasLength(2));
    expect(merged.map((message) => message.id), [
      'assistant-1',
      'notification-1',
    ]);
    expect(merged.first.text, '最终回答');
    expect(merged.first.isComplete, isTrue);
  });

  test('时间线助手消息替换同一轮的Claude legacy完成消息', () {
    const turnId = 'turn-1';
    final merged = mapper.mergeTimelineItems(
      const [
        ChatMessageModel(
          id: 'claude-message-turn-1',
          type: 'assistant',
          text: 'legacy回答',
          timestamp: '2026-09-20T00:00:01Z',
          isComplete: true,
          turnId: turnId,
        ),
      ],
      const [
        AgentTimelineItem(
          itemId: 'claude-message-stable-hash',
          sessionId: 'session-1',
          kind: 'assistant-message',
          createdAt: '2026-09-20T00:00:01Z',
          status: 'completed',
          turnId: turnId,
          text: 'timeline回答',
        ),
      ],
    );

    expect(merged, hasLength(1));
    expect(merged.single.id, 'claude-message-stable-hash');
    expect(merged.single.text, 'timeline回答');
  });

  test('时间线助手消息不删除其他轮次的legacy完成消息', () {
    final merged = mapper.mergeTimelineItems(
      const [
        ChatMessageModel(
          id: 'claude-message-turn-1',
          type: 'assistant',
          text: '上一轮回答',
          timestamp: '2026-09-20T00:00:01Z',
          isComplete: true,
          turnId: 'turn-1',
        ),
      ],
      const [
        AgentTimelineItem(
          itemId: 'claude-message-stable-hash',
          sessionId: 'session-1',
          kind: 'assistant-message',
          createdAt: '2026-09-20T00:00:02Z',
          status: 'completed',
          turnId: 'turn-2',
          text: '下一轮回答',
        ),
      ],
    );

    expect(merged, hasLength(2));
    expect(merged.map((message) => message.id), [
      'claude-message-turn-1',
      'claude-message-stable-hash',
    ]);
  });

  test('时间线合并不会把完整消息集合裁成最近两千条', () {
    final existing = [
      for (var index = 0; index < 2100; index += 1)
        ChatMessageModel(
          id: 'existing-$index',
          type: 'assistant',
          text: '历史消息 $index',
          timestamp: DateTime.utc(
            2026,
            9,
            20,
          ).add(Duration(milliseconds: index)).toIso8601String(),
          isComplete: true,
        ),
    ];

    final merged = mapper.mergeTimelineItems(existing, const [
      AgentTimelineItem(
        itemId: 'timeline-latest',
        sessionId: 'session-1',
        kind: 'assistant-message',
        createdAt: '2026-09-20T00:00:03Z',
        status: 'completed',
        text: '最新时间线回答',
      ),
    ]);

    expect(merged, hasLength(2101));
    expect(merged.first.id, 'existing-0');
    expect(merged.last.id, 'timeline-latest');
  });
}
