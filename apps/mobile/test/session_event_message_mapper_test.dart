import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/assistant_content_block.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';

void main() {
  group('SessionEventMessageMapper', () {
    const mapper = SessionEventMessageMapper();
    const session = RemoteSessionModel(
      id: 'session-1',
      provider: 'codex',
      title: '授权测试',
      workspacePath: '/data/remote_vibecoding_app',
      status: 'waiting-approval',
      command: 'codex app-server',
      args: ['thread/start', 'turn/start'],
      canResume: true,
      resumeStatus: 'resumable',
      prompt: '检查授权事件',
      createdAt: '2026-05-21T10:00:00Z',
      lastUpdatedAt: '2026-05-21T10:00:00Z',
    );

    test('Antigravity 工具进度和终态更新同一张卡片', () {
      final events = [
        for (final (event, status, output) in [
          ('item/started', 'pending', ''),
          ('item/updated', 'inProgress', 'fixture progress'),
          ('item/completed', 'completed', 'fixture result'),
          ('item/updated', 'inProgress', 'late update'),
        ])
          GatewayEvent(
            type: 'session-output',
            timestamp: session.createdAt,
            sessionId: session.id,
            payload: {
              'eventType': event,
              'jsonPayload': {
                'sourceProvider': 'antigravity',
                'turnId': 'acp-turn',
                'item': {
                  'id': 'acp-tool',
                  'type': 'dynamicToolCall',
                  'title': 'Read README',
                  'status': status,
                  'output': output,
                },
              },
            },
          ),
      ];
      final active = mapper.buildMessages(session: session, events: events.take(2).toList())
          .singleWhere((m) => m.id == 'acp-tool');
      expect(active.isComplete, isFalse);
      expect(active.eventStatus, 'inProgress');
      expect(active.details!.single.body, 'fixture progress');
      final finished = mapper.buildMessages(session: session, events: events)
          .where((m) => m.id == 'acp-tool').single;
      expect(finished.text, 'Read README');
      expect(finished.isComplete, isTrue);
      expect(finished.eventStatus, 'completed');
      expect(finished.details!.single.body, 'fixture result');
      expect(finished.exitCode, isNull);
    });

    test('Codex 分散派发保留各自的调用，重复回执不产生额外行', () {
      final messages = mapper.buildMessages(session: session, events: [
        for (final call in ['one', 'two'])
          for (final event in ['item/completed', 'item/started'])
            GatewayEvent(type: 'session-output', timestamp: session.createdAt, sessionId: session.id,
              payload: {'eventType': event, 'jsonPayload': {'turnId': 'parent', 'item': {
                'type': 'subAgentActivity', 'kind': 'started', 'id': call, 'agentThreadId': 'child-$call',
              }}}),
      ]).where((m) => m.agentLaunch).toList();
      expect(messages.map((m) => m.callId), ['one', 'two']);
      expect(messages.every((m) => m.turnId == 'parent' && m.isComplete), isTrue);
    });

    test('Claude 子工具详情开始完成合并，迟到开始不回退终态', () {
      for (final type in ['claudeTool', 'commandExecution']) {
        final events = [
          for (final status in ['running', 'failed', 'running'])
            GatewayEvent(type: 'session-output', timestamp: status,
              sessionId: 'session-1', payload: {
                'eventType': status == 'running' ? 'item/started' : 'item/completed',
                'jsonPayload': {'sourceProvider': 'claude-code', 'turnId': 'turn',
                  'item': {'id': 'child-tool', 'type': type, 'toolName': 'Read',
                    'input': {'file_path': 'README.md'}, 'output': '正文',
                    'command': 'npm test', 'aggregatedOutput': '失败日志', 'status': status}},
              }),
        ];
        final tools = mapper.buildMessages(session: session, events: events)
            .where((m) => m.id == 'child-tool').toList();
        expect(tools, hasLength(1));
        expect(tools.single.text, contains('执行失败'));
        expect(tools.single.isComplete, isTrue);
        expect(tools.single.details!.firstWhere((d) => d.title == '输出').body,
          type == 'claudeTool' ? '正文' : '失败日志');
        if (type == 'commandExecution') {
          expect(tools.single.details!.firstWhere((d) => d.title == '退出码').body, '未知');
        }
      }
    });

    test('Claude 统计快照不产生重复工具卡', () {
      final messages = mapper.buildMessages(session: session, events: [
        GatewayEvent(type: 'session-output', timestamp: 'now', sessionId: 'session-1',
          payload: {'eventType': 'claude-code/toolSnapshot', 'chunk': '统计摘要',
            'jsonPayload': {'itemId': 'tool', 'status': 'completed'}}),
      ]);
      expect(messages.where((m) => m.eventType == 'claude-code/toolSnapshot'), isEmpty);
    });

    test('Pi 工具快照不重复输出，失败未知退出码不显示零', () {
      final messages = mapper.buildMessages(session: session, events: [
        for (final status in ['inProgress', 'failed'])
          GatewayEvent(type: 'session-output', timestamp: status, sessionId: 'session-1',
            payload: {'eventType': 'pi-agent/toolSnapshot', 'jsonPayload': {
              'itemId': 'tool', 'turnId': 'turn', 'toolName': 'bash', 'status': status,
              'command': 'exit 7', 'output': status == 'failed' ? 'AB' : 'A',
            }}),
      ]);
      final tools = messages.where((m) => m.eventType == 'pi-agent/toolSnapshot').toList();
      expect(tools, hasLength(1));
      expect(tools.single.text, contains('执行失败'));
      expect(tools.single.details!.firstWhere((d) => d.title == '输出').body, 'AB');
      expect(tools.single.details!.firstWhere((d) => d.title == '退出码').body, '未知');
    });

    test('Pi 输入状态按 ID 替换，历史回放不留下排队卡', () {
      final messages = mapper.buildMessages(session: session, events: [
        for (final status in ['queued', 'sent'])
          GatewayEvent(type: 'session-output', timestamp: '2026-05-21T10:01:00Z', sessionId: 'session-1',
            payload: {'eventType': 'pi-agent/inputStatus', 'chunk': '',
              'jsonPayload': {'inputId': 'input-1', 'turnId': 'turn-1', 'status': status}}),
      ]);
      final statuses = messages.where((m) => m.eventType == 'pi-agent/inputStatus').toList();
      expect(statuses, hasLength(1));
      expect(statuses.single.text, '输入已送入模型');
      expect(statuses.single.isComplete, isTrue);
    });

    test('approval-requested 会映射为系统消息', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'approval-requested',
            timestamp: '2026-05-21T10:01:00Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'approval': {
                'id': 'approval-1',
                'summary': 'item/commandExecution/requestApproval',
                'reason': 'Codex 请求人工授权',
              },
            },
          ),
        ],
      );

      expect(messages.last.isSystem, isTrue);
      expect(messages.last.text, contains('检测到新的授权申请'));
      expect(
        messages.last.text,
        contains('item/commandExecution/requestApproval'),
      );
    });

    test('approval-resolved 会区分总是允许与自动放行', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'approval-resolved',
            timestamp: '2026-05-21T10:02:00Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'decision': 'approved',
              'approval': {
                'id': 'approval-2',
                'summary': 'item/fileChange/requestApproval',
                'status': 'approved',
                'decisionNote': 'always-approved-for-workspace',
              },
            },
          ),
          GatewayEvent(
            type: 'approval-resolved',
            timestamp: '2026-05-21T10:03:00Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'decision': 'approved',
              'approval': {
                'id': 'approval-3',
                'summary': 'item/fileChange/requestApproval',
                'status': 'approved',
                'decisionNote': 'auto-approved-for-workspace',
              },
            },
          ),
        ],
      );

      expect(messages[1].text, contains('已加入当前项目的自动允许规则'));
      expect(messages[2].text, contains('已按当前项目规则自动放行'));
    });

    test('commandExecution 会映射为紧凑命令卡片', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:04:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'item': {
                  'type': 'commandExecution',
                  'id': 'cmd-1',
                  'command': "/bin/bash -lc 'git status --short --branch'",
                  'aggregatedOutput': '## main',
                  'exitCode': 0,
                },
              },
            },
          ),
        ],
      );

      expect(messages.last.isCommand, isTrue);
      expect(messages.last.tag, 'Git');
      expect(messages.last.text, contains('git status'));
      expect(messages.last.details![0].title, '命令');
      expect(messages.last.details![1].title, '输出');
    });

    test('fileChange 会映射为代码变更摘要卡片', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:05:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'item': {
                  'type': 'fileChange',
                  'id': 'change-1',
                  'changes': [
                    {
                      'path':
                          '/data/remote_vibecoding_app/apps/mobile/lib/a.dart',
                      'diff': '+a',
                    },
                    {
                      'path':
                          '/data/remote_vibecoding_app/apps/mobile/lib/b.dart',
                      'diff': '+b',
                    },
                  ],
                },
              },
            },
          ),
        ],
      );

      expect(messages.last.isCommand, isTrue);
      expect(messages.last.tag, '代码变更');
      expect(messages.last.text, contains('a.dart'));
      expect(messages.last.details![1].title, '变更详情');
    });

    test('turn diff 会直接显示真实文件名而不是通用文案', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-09-29T08:00:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'turn/diff/updated',
              'jsonPayload': {
                'turnId': 'turn-diff-files',
                'diff': '''diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+next
diff --git a/lib/old.dart b/lib/new.dart
similarity index 90%
rename from lib/old.dart
rename to lib/new.dart''',
              },
            },
          ),
        ],
      );

      expect(messages.last.isCommand, isTrue);
      expect(messages.last.tag, '代码变更');
      expect(messages.last.turnId, 'turn-diff-files');
      expect(messages.last.text, 'a.ts、new.dart');
      expect(messages.last.text, isNot(contains('本轮生成了代码变更')));
      expect(messages.last.details!.first.title, 'Diff 详情');
    });

    test('空 turn diff 使用短文件变更文案', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-09-29T08:00:01Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'turn/diff/updated',
              'jsonPayload': {'diff': ''},
            },
          ),
        ],
      );

      expect(messages.last.text, '文件变更');
    });

    test('Claude Code 流式助手消息优先展示 delta 而不是 threadId JSON', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:05:30Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/agentMessage/delta',
              'chunk':
                  '{"threadId":"claude-thread-1","turnId":"turn-1","itemId":"claude-delta-turn-1","delta":"你好"}',
              'jsonPayload': {
                'threadId': 'claude-thread-1',
                'turnId': 'turn-1',
                'itemId': 'claude-delta-turn-1',
                'delta': '你好',
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:05:31Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/agentMessage/delta',
              'chunk':
                  '{"threadId":"claude-thread-1","turnId":"turn-1","itemId":"claude-delta-turn-1","delta":"，我正在处理。"}',
              'jsonPayload': {
                'threadId': 'claude-thread-1',
                'turnId': 'turn-1',
                'itemId': 'claude-delta-turn-1',
                'delta': '，我正在处理。',
              },
            },
          ),
        ],
      );

      final assistantMessages = messages
          .where((message) => message.isAssistant)
          .toList();
      expect(assistantMessages.last.text, '你好，我正在处理。');
      expect(assistantMessages.last.text, isNot(contains('threadId')));
    });

    test('Claude Code 最终消息会替换同轮次的生成中消息', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:05:30Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/agentMessage/delta',
              'jsonPayload': {
                'threadId': 'claude-thread-1',
                'turnId': 'turn-1',
                'itemId': 'claude-delta-turn-1',
                'delta': '你好',
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:05:31Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'threadId': 'claude-thread-1',
                'turnId': 'turn-1',
                'item': {
                  'type': 'agentMessage',
                  'id': 'claude-message-turn-1',
                  'text': '你好',
                },
              },
            },
          ),
        ],
      );

      final assistantMessages = messages
          .where((message) => message.isAssistant)
          .toList();
      expect(assistantMessages, hasLength(1));
      expect(assistantMessages.single.text, '你好');
      expect(assistantMessages.single.isComplete, isTrue);
    });

    test('旧版截断终态不会覆盖完整流式正文', () {
      final legacyPrefix = List.filled(4000, '长').join();
      final completeText = '$legacyPrefix真实尾部';
      final messages = mapper.buildMessages(
        session: session,
        events: [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-08-19T01:00:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/agentMessage/delta',
              'jsonPayload': {
                'threadId': 'claude-thread-long',
                'turnId': 'turn-long',
                'itemId': 'claude-delta-turn-long',
                'delta': completeText,
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-08-19T01:00:01Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'threadId': 'claude-thread-long',
                'turnId': 'turn-long',
                'item': {
                  'type': 'agentMessage',
                  'id': 'claude-message-turn-long',
                  'phase': 'final_answer',
                  'text': '$legacyPrefix…',
                },
              },
            },
          ),
        ],
      );

      final assistant = messages.singleWhere((message) => message.isAssistant);
      expect(assistant.text, completeText);
      expect(assistant.isComplete, isTrue);
      expect(assistant.assistantPhase, 'final_answer');
    });

    test('生成图片实时事件会立即映射为助手图片消息', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-generated-image',
            timestamp: '2026-05-21T10:05:40Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'turnId': 'turn-image-1',
              'imageId': 'image-1',
              'sha256': 'sha-image-1',
              'mimeType': 'image/png',
              'byteSize': 12,
              'relativePath':
                  '.rcodex/generated-images/session-1/sha-image-1.png',
              'base64': 'iVBORw0KGgo=',
              'historyAvailable': true,
            },
          ),
        ],
      );

      final assistant = messages.singleWhere((message) => message.isAssistant);
      expect(assistant.turnId, 'turn-image-1');
      expect(assistant.generatedImages, hasLength(1));
      expect(assistant.generatedImages.single.sha256, 'sha-image-1');
      expect(assistant.generatedImages.single.base64, 'iVBORw0KGgo=');
      expect(assistant.isComplete, isTrue);
    });

    test('生成图片事件不按 revisedPrompt 文本过滤', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-generated-image',
            timestamp: '2026-05-21T10:05:40Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'turnId': 'turn-image-noop',
              'imageId': 'image-noop',
              'sha256': 'sha-image-noop',
              'mimeType': 'image/png',
              'byteSize': 12,
              'relativePath':
                  '.rcodex/generated-images/session-1/sha-image-noop.png',
              'revisedPrompt': 'noop',
              'historyAvailable': true,
            },
          ),
        ],
      );

      final assistant = messages.singleWhere((message) => message.isAssistant);
      expect(assistant.turnId, 'turn-image-noop');
      expect(assistant.generatedImages, hasLength(1));
      expect(assistant.generatedImages.single.sha256, 'sha-image-noop');
      expect(assistant.generatedImages.single.revisedPrompt, 'noop');
    });

    test('同轮多张生成图片独立归位并保持完成状态', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-generated-image',
            timestamp: '2026-05-21T10:05:40Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'turnId': 'turn-image-1',
              'imageId': 'image-1',
              'sha256': 'sha-image-1',
              'mimeType': 'image/png',
              'byteSize': 12,
              'relativePath': '.rcodex/generated-images/image-1.png',
              'base64': 'iVBORw0KGgo=',
              'historyAvailable': true,
            },
          ),
          GatewayEvent(
            type: 'session-generated-image',
            timestamp: '2026-05-21T10:05:41Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'turnId': 'turn-image-1',
              'imageId': 'image-2',
              'sha256': 'sha-image-2',
              'mimeType': 'image/png',
              'byteSize': 12,
              'relativePath': '.rcodex/generated-images/image-2.png',
              'base64': 'iVBORw0KGgo=',
              'historyAvailable': true,
            },
          ),
        ],
      );

      final assistants = messages
          .where((message) => message.isAssistant)
          .toList();
      expect(assistants, hasLength(2));
      expect(assistants.map((m) => m.timestamp), [
        '2026-05-21T10:05:40Z',
        '2026-05-21T10:05:41Z',
      ]);
      expect(assistants.map((m) => m.generatedImages.single.sha256), [
        'sha-image-1',
        'sha-image-2',
      ]);
      expect(assistants.every((m) => m.isComplete), isTrue);
    });

    test('助手最终消息不迁移同轮实时图片并去除重复 Markdown', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-generated-image',
            timestamp: '2026-05-21T10:05:40Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'turnId': 'turn-image-1',
              'imageId': 'image-1',
              'sha256': 'sha-image-1',
              'mimeType': 'image/png',
              'byteSize': 12,
              'relativePath':
                  '.rcodex/generated-images/session-1/sha-image-1.png',
              'base64': 'iVBORw0KGgo=',
              'historyAvailable': true,
            },
          ),
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:05:41Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'turnId': 'turn-image-1',
                'item': {
                  'type': 'agentMessage',
                  'id': 'assistant-image-1',
                  'text':
                      '图片生成完成。\n\n![生成图片 1](.rcodex/generated-images/session-1/sha-image-1.png)',
                },
              },
            },
          ),
        ],
      );

      final assistantMessages = messages
          .where((message) => message.isAssistant)
          .toList();
      expect(assistantMessages, hasLength(2));
      expect(assistantMessages.first.eventType, 'session-generated-image');
      expect(assistantMessages.first.generatedImages, hasLength(1));
      expect(assistantMessages.last.id, 'assistant-image-1');
      expect(assistantMessages.last.text, '图片生成完成。');
      expect(assistantMessages.last.generatedImages, isEmpty);
      expect(assistantMessages.every((m) => m.isComplete), isTrue);
    });

    test('迟到的同轮图片事件保留原时间并独立于助手最终消息', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:05:41Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'turnId': 'turn-image-late',
                'item': {
                  'type': 'agentMessage',
                  'id': 'assistant-image-late',
                  'text': '任务已经完成。',
                },
              },
            },
          ),
          GatewayEvent(
            type: 'session-generated-image',
            timestamp: '2026-05-21T10:05:40Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'turnId': 'turn-image-late',
              'imageId': 'image-late',
              'sha256': 'sha-image-late',
              'mimeType': 'image/png',
              'byteSize': 12,
              'relativePath':
                  '.rcodex/generated-images/session-1/sha-image-late.png',
              'base64': 'iVBORw0KGgo=',
              'historyAvailable': true,
            },
          ),
        ],
      );

      final assistantMessages = messages
          .where((message) => message.isAssistant)
          .toList();
      expect(assistantMessages, hasLength(2));
      final answer = assistantMessages.singleWhere(
        (m) => m.id == 'assistant-image-late',
      );
      final image = assistantMessages.singleWhere(
        (m) => m.eventType == 'session-generated-image',
      );
      expect(answer.text, '任务已经完成。');
      expect(answer.generatedImages, isEmpty);
      expect(image.timestamp, '2026-05-21T10:05:40Z');
      expect(image.generatedImages, hasLength(1));
      expect(image.generatedImages.single.sha256, 'sha-image-late');
    });

    test('助手完成消息保留有序内联可视化内容块', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-07-20T10:05:41Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'item': {
                  'type': 'agentMessage',
                  'id': 'assistant-inline-vis',
                  'text': '前文和预览',
                  'contentBlocks': [
                    {'type': 'markdown', 'text': '前文'},
                    {
                      'type': 'inline-visualization',
                      'file': 'reports/theme.html',
                      'displayName': 'theme.html',
                    },
                    {'type': 'markdown', 'text': '后文'},
                  ],
                },
              },
            },
          ),
        ],
      );

      final assistant = messages.singleWhere((message) => message.isAssistant);
      expect(assistant.contentBlocks, hasLength(3));
      expect(assistant.contentBlocks[0], isA<AssistantMarkdownBlockModel>());
      final visualization =
          assistant.contentBlocks[1] as AssistantInlineVisualizationBlockModel;
      expect(visualization.file, 'reports/theme.html');
      expect(assistant.contentBlocks[2], isA<AssistantMarkdownBlockModel>());
    });

    test('非法可视化内容块被忽略并保留原正文回退', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-07-20T10:05:42Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'item': {
                  'type': 'agentMessage',
                  'id': 'assistant-invalid-inline-vis',
                  'text': '保留原正文',
                  'contentBlocks': [
                    {'type': 'inline-visualization', 'file': '../escape.html'},
                  ],
                },
              },
            },
          ),
        ],
      );

      final assistant = messages.singleWhere((message) => message.isAssistant);
      expect(assistant.text, '保留原正文');
      expect(assistant.contentBlocks, isEmpty);
    });

    test('真实首轮 session-user-input 不会被隐藏的会话 prompt 去重', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-user-input',
            timestamp: '2026-05-21T10:06:00Z',
            sessionId: 'session-1',
            payload: {'prompt': '检查授权事件'},
          ),
        ],
      );

      final userMessages = messages.where((message) => message.isUser).toList();
      expect(userMessages, hasLength(2));
      expect(userMessages.first.id, 'prompt-session-1');
      expect(userMessages.last.text, '检查授权事件');
      expect(userMessages.last.id, isNot('prompt-session-1'));
    });

    test('重复到达的真实 session-user-input 仍只显示一次', () {
      final event = const GatewayEvent(
        type: 'session-user-input',
        timestamp: '2026-05-21T10:06:00Z',
        sessionId: 'session-1',
        payload: {'prompt': '检查授权事件'},
      );
      final initial = mapper.buildMessages(session: session, events: [event]);
      final messages = mapper.applyEvent(
        currentMessages: initial,
        event: event,
      );

      final realUserMessages = messages
          .where(
            (message) => message.isUser && message.id != 'prompt-session-1',
          )
          .toList();
      expect(realUserMessages, hasLength(1));
    });

    test('session-user-input 会保留附件和工作区引用文件', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-user-input',
            timestamp: '2026-05-21T10:06:30Z',
            sessionId: 'session-1',
            payload: {
              'prompt': '根据文件检查问题',
              'attachments': [{ 'id': 'img', 'kind': 'image', 'originalName': 'synthetic.png',
                'mimeType': 'image/png', 'size': 68, 'relativePath': '.rcodex/attachments/session-1/synthetic.png',
                'absolutePath': '/synthetic/synthetic.png' }],
              'workspaceFileRefs': [
                {
                  'name': 'app.dart',
                  'path': 'apps/mobile/lib/app.dart',
                  'size': 120,
                  'modifiedAt': '2026-05-21T10:06:00Z',
                },
              ],
            },
          ),
        ],
      );

      final userMessages = messages.where((message) => message.isUser).toList();
      expect(userMessages.last.attachments.single.originalName, 'synthetic.png');
      expect(userMessages.last.workspaceFileRefs, hasLength(1));
      expect(
        userMessages.last.workspaceFileRefs.single.path,
        'apps/mobile/lib/app.dart',
      );
    });

    test('session-finished 会根据状态输出更明确的结束文案', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-finished',
            timestamp: '2026-05-21T10:07:00Z',
            sessionId: 'session-1',
            payload: {
              'session': {'status': 'failed'},
            },
          ),
        ],
      );

      expect(messages.last.isSystem, isTrue);
      expect(messages.last.text, '本次会话执行失败');
    });

    test('连续重复的 session-finished 只显示一条终态提示', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-finished',
            timestamp: '2026-05-21T10:07:00Z',
            sessionId: 'session-1',
            payload: {
              'session': {'status': 'completed'},
            },
          ),
          GatewayEvent(
            type: 'session-finished',
            timestamp: '2026-05-21T10:07:01Z',
            sessionId: 'session-1',
            payload: {
              'session': {'status': 'completed'},
            },
          ),
        ],
      );

      expect(
        messages.where((message) => message.text == '本次会话已完成'),
        hasLength(1),
      );
    });

    test('LLM 异常事件即使 chunk 为空也会展示 jsonPayload 文案', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-05-21T10:08:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'error/llm-reconnecting',
              'jsonPayload': {
                'threadId': 'thread-1',
                'turnId': 'turn-1',
                'error': 'LLM 连接异常，正在重新连接。',
              },
            },
          ),
        ],
      );

      expect(messages.last.isSystem, isTrue);
      expect(messages.last.text, 'LLM 连接异常，正在重新连接。');
      expect(messages.last.details, isNotEmpty);
    });

    test('warning 顶层压缩提醒显示可读摘要并保留含义', () {
      const notice =
          'Heads up: Long threads and multiple compactions can cause the model '
          'to be less accurate. Start a new thread when possible to keep '
          'threads small and targeted.';
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-06-09T15:39:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'warning/context-window',
              'threadId': '019e733b-22ed-7500-8050-2916e54789c0',
              'message': notice,
            },
          ),
        ],
      );

      expect(messages.last.isSystem, isTrue);
      expect(messages.last.text, '对话较长，回答准确性可能下降');
      expect(messages.last.details, isNotEmpty);
      expect(messages.last.details!.first.body, contains('新建会话'));
    });

    test('记忆引用事件会合并到对应助手消息', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-07-25T10:00:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'turnId': 'turn-memory-1',
                'item': {
                  'type': 'agentMessage',
                  'id': 'agent-memory-1',
                  'text': '已根据之前的项目约定完成。',
                },
              },
            },
          ),
          GatewayEvent(
            type: 'session-memory-citation',
            timestamp: '2026-07-25T10:00:01Z',
            sessionId: 'session-1',
            payload: {
              'sessionId': 'session-1',
              'turnId': 'turn-memory-1',
              'itemId': 'agent-memory-1',
              'sourceThreadCount': 2,
              'entries': [
                {'note': '项目默认使用中文提交信息', 'sourceLabel': '历史记忆 1'},
              ],
            },
          ),
        ],
      );

      final assistant = messages.firstWhere(
        (message) => message.id == 'agent-memory-1',
      );
      expect(assistant.memoryCitation?.sourceThreadCount, 2);
      expect(assistant.memoryCitation?.entries.single.note, '项目默认使用中文提交信息');
    });

    test('Codex 助手完成事件会保留消息阶段', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-07-25T10:01:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'turnId': 'turn-phase-1',
                'item': {
                  'type': 'agentMessage',
                  'id': 'agent-phase-1',
                  'phase': 'commentary',
                  'text': '正在检查现有实现。',
                },
              },
            },
          ),
        ],
      );

      final assistant = messages.firstWhere(
        (message) => message.id == 'agent-phase-1',
      );
      expect(assistant.assistantPhase, 'commentary');
      expect(assistant.isCommentary, isTrue);
      expect(assistant.isFinalAnswer, isFalse);
    });

    test('agentMessage started 会提前建立带阶段的流式消息', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-07-25T10:02:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/started',
              'jsonPayload': {
                'turnId': 'turn-phase-2',
                'item': {
                  'type': 'agentMessage',
                  'id': 'agent-phase-2',
                  'phase': 'final_answer',
                  'text': '',
                },
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-07-25T10:02:01Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/agentMessage/delta',
              'jsonPayload': {
                'turnId': 'turn-phase-2',
                'itemId': 'agent-phase-2',
                'delta': '最终答复',
              },
            },
          ),
        ],
      );

      final assistant = messages.firstWhere(
        (message) => message.id == 'agent-phase-2',
      );
      expect(assistant.text, '最终答复');
      expect(assistant.assistantPhase, 'final_answer');
      expect(assistant.isFinalAnswer, isTrue);
    });

    test('长会话消息映射不再固定裁剪最近五轮', () {
      final events = <GatewayEvent>[];
      for (var index = 1; index <= 7; index++) {
        events.add(
          GatewayEvent(
            type: 'session-user-input',
            timestamp: '2026-07-25T11:00:0$index.000Z',
            sessionId: 'session-1',
            payload: {'prompt': '第 $index 轮问题'},
          ),
        );
        events.add(
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-07-25T11:00:0$index.500Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'turnId': 'turn-$index',
                'item': {
                  'type': 'agentMessage',
                  'id': 'assistant-$index',
                  'text': '第 $index 轮回答',
                },
              },
            },
          ),
        );
      }

      final messages = mapper.buildMessages(session: session, events: events);

      expect(
        messages
            .where((message) => message.isUser)
            .map((message) => message.text),
        containsAll(['第 1 轮问题', '第 7 轮问题']),
      );
      expect(
        messages
            .where((message) => message.isAssistant)
            .map((message) => message.text),
        containsAll(['第 1 轮回答', '第 7 轮回答']),
      );
    });

    test('DeepSeek Harness 上下文注入只展示安全来源摘要', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-09-11T10:00:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'provider/contextInjected',
              'jsonPayload': {
                'sourceProvider': 'deepseek-harness',
                'contextType': 'agent-instructions',
                'label': 'AGENTS.md',
                'path': '/data/project/AGENTS.md',
                'content': '不能展示的系统提示正文',
              },
            },
          ),
        ],
      );

      final contextMessage = messages.singleWhere(
        (message) => message.eventType == 'provider/contextInjected',
      );
      expect(contextMessage.isSystem, isTrue);
      expect(contextMessage.tag, '上下文注入');
      expect(contextMessage.text, 'AGENTS.md');
      expect(
        contextMessage.details?.map((detail) => detail.body).join('\n'),
        isNot(contains('不能展示的系统提示正文')),
      );
    });

    test('DeepSeek Harness Bash 和 Read 结果合并到对应工具卡片', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-09-11T10:01:00Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/started',
              'jsonPayload': {
                'sourceProvider': 'deepseek-harness',
                'turnId': 'turn-dsh',
                'itemId': 'tool-bash',
                'itemType': 'commandExecution',
                'toolName': 'Bash',
                'summary': '确认当前工作目录',
                'command': 'pwd',
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-09-11T10:01:01Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/commandExecution/outputDelta',
              'chunk': '/data/project',
              'jsonPayload': {
                'sourceProvider': 'deepseek-harness',
                'turnId': 'turn-dsh',
                'itemId': 'tool-bash',
                'itemType': 'commandExecution',
                'toolName': 'Bash',
                'summary': '确认当前工作目录',
                'command': 'pwd',
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-09-11T10:01:02Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/started',
              'jsonPayload': {
                'sourceProvider': 'deepseek-harness',
                'turnId': 'turn-dsh',
                'itemId': 'tool-read',
                'itemType': 'dynamicToolCall',
                'toolName': 'Read',
                'summary': 'AGENTS.md',
                'path': 'AGENTS.md',
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            timestamp: '2026-09-11T10:01:03Z',
            sessionId: 'session-1',
            payload: {
              'eventType': 'item/commandExecution/outputDelta',
              'chunk': '已读取 AGENTS.md（120 行）',
              'jsonPayload': {
                'sourceProvider': 'deepseek-harness',
                'turnId': 'turn-dsh',
                'itemId': 'tool-read',
                'itemType': 'dynamicToolCall',
                'toolName': 'Read',
                'summary': 'AGENTS.md',
                'path': 'AGENTS.md',
              },
            },
          ),
        ],
      );

      final tools = messages.where((message) => message.isCommand).toList();
      expect(tools, hasLength(2));
      expect(tools[0].id, 'tool-bash');
      expect(tools[0].tag, 'Bash');
      expect(tools[0].text, '确认当前工作目录');
      expect(
        tools[0].details?.map((detail) => detail.body).join('\n'),
        contains('pwd'),
      );
      expect(
        tools[0].details?.map((detail) => detail.body).join('\n'),
        contains('/data/project'),
      );
      expect(tools[1].id, 'tool-read');
      expect(tools[1].tag, 'Read');
      expect(
        tools[1].details?.map((detail) => detail.body).join('\n'),
        contains('已读取 AGENTS.md（120 行）'),
      );
    });
  });
}
