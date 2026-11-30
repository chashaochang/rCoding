import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/services/session_claude_tool_detail.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';

void main() {
  const mapper = AgentTimelineMessageMapper();

  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  ChatMessageModel mapTool(
    Map<String, dynamic> detail, {
    String status = 'completed',
    String? name,
    String? error,
    int? elapsedSeconds,
  }) {
    return mapper.mapTimelineItems([
      AgentTimelineItem(
        itemId: 'tool-1',
        sessionId: 'session-1',
        kind: 'tool-call',
        createdAt: '2026-10-15T09:00:00Z',
        status: status,
        name: name,
        detail: detail,
        error: error,
        elapsedSeconds: elapsedSeconds,
      ),
    ]).single;
  }

  Map<String, String> sections(ChatMessageModel message) => {
    for (final detail in message.details ?? const <ChatMessageDetail>[])
      detail.title: detail.body,
  };

  test('结构化工具保留原生 callId，发起标记只取协议而非正文', () {
    for (final name in ['Task', 'Agent', 'subagent', 'spawnAgent']) {
      final item = AgentTimelineItem.fromJson({
        'itemId': 'namespaced-item',
        'callId': 'native-call',
        'kind': 'tool-call',
        'name': name,
        'detail': {'type': 'plain-text', 'text': '执行任务'},
      });
      final message = mapper.mapTimelineItems([item]).single;
      expect(message.id, 'namespaced-item');
      expect(message.callId, 'native-call');
      expect(message.agentLaunch, isTrue);
      final copy = message.copyWith(text: 'updated');
      expect(copy.callId, 'native-call');
      expect(copy.agentLaunch, isTrue);
      final replaced = copy.copyWith(replaceEventMetadata: true);
      expect(replaced.callId, isNull);
      expect(replaced.agentLaunch, isFalse);
      expect(copy.copyWith(agentLaunch: false).agentLaunch, isFalse);
    }
    expect(mapTool({'type': 'subagent'}).agentLaunch, isTrue);
    expect(
      mapTool({
        'type': 'plain-text',
        'text': 'Task Agent spawnAgent',
      }, name: 'Read').agentLaunch,
      isFalse,
    );
    final noId = AgentTimelineItem.fromJson({
      'itemId': 'not-native',
      'kind': 'tool-call',
    });
    expect(noId.agentLaunch, isFalse);
    expect(mapper.mapTimelineItems([noId]).single.callId, isNull);
    final explicit = AgentTimelineItem.fromJson({
      'itemId': 'tool',
      'kind': 'tool-call',
      'agentLaunch': true,
    });
    expect(mapper.mapTimelineItems([explicit]).single.agentLaunch, isTrue);
    for (final invalid in ['', ' ', 123]) {
      expect(AgentTimelineItem.fromJson({'callId': invalid}).callId, isNull);
    }
  });

  test('旧 Claude 工具和 shell 保留 callId，内嵌 Timeline 不用 itemId 冒充', () {
    ChatMessageModel legacy(Map<String, dynamic> item) =>
        claudeToolDetailMessage(
          const GatewayEvent(
            type: 'session-output',
            timestamp: '2026-11-02T10:00:00Z',
          ),
          {
            'eventType': 'item/completed',
            'jsonPayload': {
              'sourceProvider': 'claude-code',
              'turnId': 'parent',
              'item': item,
            },
          },
        )!;
    for (final tool in ['Task', 'Agent', 'subagent', 'spawnAgent', 'Read']) {
      final message = legacy({
        'type': 'claudeTool',
        'id': 'native-id',
        'toolName': tool,
      });
      expect(message.callId, 'native-id');
      expect(message.agentLaunch, tool != 'Read');
    }
    final shell = legacy({
      'type': 'commandExecution',
      'id': 'shell-id',
      'callId': 'shell-call',
      'command': 'true',
    });
    expect(shell.callId, 'shell-call');
    expect(shell.agentLaunch, isFalse);
    expect(
      legacy({'type': 'commandExecution', 'id': 'shell-id'}).callId,
      'shell-id',
    );
    final timeline = legacy({
      'id': 'outer-id',
      'timelineItem': {
        'itemId': 'timeline-id',
        'callId': 'sdk-call',
        'kind': 'tool-call',
        'name': 'Task',
        'detail': {'type': 'subagent'},
      },
    });
    expect(timeline.id, 'timeline-id');
    expect(timeline.callId, 'sdk-call');
    expect(timeline.agentLaunch, isTrue);
  });

  test('fromJson 读取工具错误与运行时长', () {
    final item = AgentTimelineItem.fromJson(const {
      'itemId': 'tool-1',
      'sessionId': 'session-1',
      'kind': 'tool-call',
      'createdAt': '2026-10-15T09:00:00Z',
      'error': '工具未返回结果，轮次已结束',
      'elapsedSeconds': 30,
    });
    expect(item.error, '工具未返回结果，轮次已结束');
    expect(item.elapsedSeconds, 30);
  });

  test('读取文件展示范围与正文', () {
    final message = mapTool(const {
      'type': 'read',
      'path': '/w/lib/a.dart',
      'startLine': 10,
      'endLine': 20,
      'content': 'void main() {}',
    });
    expect(message.text, '读取文件: a.dart');
    expect(sections(message), {
      '路径': '/w/lib/a.dart  (第 10-20 行)',
      '文件内容': 'void main() {}',
    });
  });

  test('编辑文件有 diff 时只展示 diff，缺 diff 时展示修改前后', () {
    final withDiff = mapTool(const {
      'type': 'edit',
      'path': '/w/a.ts',
      'before': 'a = 1',
      'after': 'a = 2',
      'diff': '@@ -1,1 +1,1 @@\n-a = 1\n+a = 2',
    });
    expect(sections(withDiff), {
      '路径': '/w/a.ts',
      'Diff 详情': '@@ -1,1 +1,1 @@\n-a = 1\n+a = 2',
    });

    final withoutDiff = mapTool(const {
      'type': 'edit',
      'path': '/w/a.ts',
      'before': 'a = 1',
      'after': 'a = 2',
      'result': 'The file has been updated.',
    });
    expect(sections(withoutDiff).keys, ['路径', '修改前', '修改后', '结果']);
  });

  test('写入文件展示写入内容与结果', () {
    final message = mapTool(const {
      'type': 'write',
      'path': '/w/new.md',
      'content': '# 标题',
      'result': '已创建文件',
    });
    expect(message.text, '写入文件: new.md');
    expect(sections(message), {
      '路径': '/w/new.md',
      '写入内容': '# 标题',
      '结果': '已创建文件',
    });
  });

  test('搜索优先展示输出，没有输出时展示匹配文件', () {
    final message = mapTool(const {
      'type': 'search',
      'query': 'TODO',
      'matches': ['a.ts', 'b.ts'],
    });
    expect(sections(message), {'搜索': 'TODO', '结果': 'a.ts\nb.ts'});
  });

  test('命令只在非零退出码时展示退出码', () {
    expect(
      sections(
        mapTool(const {
          'type': 'shell',
          'command': 'npm test',
          'output': 'ok',
          'exitCode': 0,
        }),
      ).keys,
      ['命令', '输出'],
    );
    final failed = mapTool(const {
      'type': 'shell',
      'command': 'npm test',
      'output': '1 failed',
      'exitCode': 1,
    }, status: 'failed');
    expect(sections(failed)['退出码'], '1');
    expect(failed.tag, isNull);
    expect(failed.eventStatus, 'failed');
    expect(failed.exitCode, 1);
  });

  test('网页抓取、子代理、内置协作工具都有可读标题和详情', () {
    final fetch = mapTool(const {
      'type': 'fetch',
      'url': 'https://example.com',
      'statusCode': 200,
      'output': '页面摘要',
    });
    expect(fetch.text, '获取网页: https://example.com');
    expect(sections(fetch), {
      '网址': 'https://example.com',
      '状态码': '200',
      '结果': '页面摘要',
    });

    final subagent = mapTool(const {
      'type': 'subagent',
      'agentType': 'Explore',
      'task': '调研配置\n更多说明',
      'result': '找到 3 处',
    });
    expect(subagent.text, '子代理 Explore: 调研配置');
    expect(sections(subagent), {'任务': '调研配置\n更多说明', '结果': '找到 3 处'});

    final todo = mapTool(const {
      'type': 'plain-text',
      'text': '待办清单\n[x] 读代码\n[ ] 跑测试',
    }, name: 'TodoWrite');
    expect(todo.text, '待办清单');
    expect(sections(todo), {'TodoWrite': '待办清单\n[x] 读代码\n[ ] 跑测试'});
  });

  test('已取消的工具按终态显示并附带失败原因', () {
    final message = mapTool(
      const {'type': 'shell', 'command': 'sleep 100'},
      status: 'cancelled',
      error: '工具未返回结果，轮次已结束',
      elapsedSeconds: 90,
    );
    expect(message.isComplete, isTrue);
    expect(sections(message), {'命令': 'sleep 100', '失败原因': '工具未返回结果，轮次已结束'});
  });

  test('运行中的工具展示已运行时长', () {
    final message = mapTool(
      const {'type': 'subagent', 'task': '调研'},
      status: 'running',
      elapsedSeconds: 95,
    );
    expect(message.isComplete, isFalse);
    expect(sections(message)['已运行'], '1 分 35 秒');
  });

  test('英文界面翻译新增详情标题，正文保持原文', () {
    AppText.setLocalePreset(AppLocalePreset.en);
    final message = mapTool(
      const {
        'type': 'read',
        'path': '/w/a.dart',
        'startLine': 5,
        'content': '原文',
      },
      status: 'failed',
      error: 'File not found',
    );
    expect(sections(message), {
      'Path': '/w/a.dart  (from line 5)',
      'File content': '原文',
      'Failure reason': 'File not found',
    });
  });
}
