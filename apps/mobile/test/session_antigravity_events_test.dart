import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';

void main() {
  const mapper = SessionEventMessageMapper();
  const session = RemoteSessionModel(
    id: 's',
    provider: 'antigravity',
    title: '反重力',
    workspacePath: '/tmp',
    status: 'completed',
    command: 'agy',
    args: ['acp'],
    canResume: true,
    resumeStatus: 'resumable',
    prompt: '修改文件',
    createdAt: '2026-11-21T10:00:00Z',
    lastUpdatedAt: '2026-11-21T10:01:00Z',
  );
  GatewayEvent output(
    String type,
    Map<String, dynamic> data, {
    String chunk = '',
  }) => GatewayEvent(
    type: 'session-output',
    sessionId: session.id,
    timestamp: session.createdAt,
    payload: {
      'eventType': type,
      'chunk': chunk,
      'jsonPayload': {
        'sourceProvider': 'antigravity',
        'turnId': 'turn',
        ...data,
      },
    },
  );

  test('工具保留语义类型、命令、退出码、全文及历史补丁入口，迟到更新不回退', () {
    final item = <String, dynamic>{
      'id': 'tool',
      'type': 'dynamicToolCall',
      'title': '修改文件',
      'toolType': 'edit',
      'status': 'completed',
      'command': 'npm test',
      'exitCode': 7,
      'details': [
        {
          'key': 'output',
          'title': '输出',
          'body': '日志预览',
          'truncated': true,
          'content': {'contentRef': 'full-output'},
        },
        {
          'key': 'diff',
          'title': 'Diff 详情',
          'body': '-before\n+after',
          'format': 'diff',
          'path': 'example.txt',
          'truncated': true,
          'content': {'contentRef': 'full-diff'},
        },
      ],
    };
    final messages = mapper.buildMessages(
      session: session,
      events: [
        output('item/completed', {'item': item}),
        output('item/updated', {
          'item': {...item, 'status': 'inProgress'},
        }),
      ],
    );
    final tool = messages.singleWhere((message) => message.id == 'tool');
    expect(tool.toolType, 'edit');
    expect(tool.eventStatus, 'completed');
    expect(tool.isComplete, isTrue);
    expect(tool.command, 'npm test');
    expect(tool.exitCode, 7);
    expect(tool.details!.first.contentRef, 'full-output');
    final diff = tool.details!.singleWhere((detail) => detail.isDiff);
    expect(diff.diffContentRef, 'full-diff');
    expect(diff.contentRef, isNull);
    expect(diff.filePath, 'example.txt');
  });

  test('全文不可用时明确提示，思考与压缩沿用现有卡片并保留引用', () {
    final messages = mapper.buildMessages(
      session: session,
      events: [
        output('item/completed', {
          'item': {
            'id': 'read',
            'type': 'dynamicToolCall',
            'title': '读取',
            'status': 'completed',
            'toolType': 'read',
            'details': [
              {'title': '输出', 'body': '预览', 'truncated': true},
            ],
          },
        }),
        output('item/reasoning/textDelta', {'itemId': 'thought'}, chunk: '分析'),
        output('item/reasoning/completed', {
          'itemId': 'thought',
          'text': '思考预览',
          'status': 'cancelled',
          'textTruncated': true,
          'textContent': {'contentRef': 'full-thought'},
        }),
        output('item/completed', {
          'item': {
            'id': 'compact',
            'type': 'contextCompaction',
            'status': 'completed',
            'summary': '压缩摘要',
            'summaryTruncated': true,
            'summaryContent': {'contentRef': 'full-summary'},
          },
        }),
        output('antigravity/notice', {'message': '检查完成'}),
      ],
    );
    final read = messages.singleWhere((message) => message.id == 'read');
    expect(read.details!.last.body, contains('完整内容未保留'));
    final thought = messages.singleWhere(
      (message) => message.id == 'reasoning-thought',
    );
    expect(thought.text, '思考已中断');
    expect(thought.details!.first.contentRef, 'full-thought');
    expect(
      messages
          .singleWhere((message) => message.id == 'compact')
          .details!
          .any((detail) => detail.contentRef == 'full-summary'),
      isTrue,
    );
    expect(messages.any((message) => message.text == '检查完成'), isTrue);
  });

  test('DevEco Code 共用 ACP 工具事件投影并正确渲染 deveco-code/notice', () {
    const devecoSession = RemoteSessionModel(
      id: 's-deveco',
      provider: 'deveco-code',
      title: 'DevEco Code',
      workspacePath: '/tmp',
      status: 'completed',
      command: 'deveco',
      args: ['acp'],
      canResume: true,
      resumeStatus: 'resumable',
      prompt: '运行测试',
      createdAt: '2026-11-27T11:00:00Z',
      lastUpdatedAt: '2026-11-27T11:01:00Z',
    );
    final messages = mapper.buildMessages(
      session: devecoSession,
      events: [
        const GatewayEvent(
          type: 'session-output',
          sessionId: 's-deveco',
          timestamp: '2026-11-27T11:00:00Z',
          payload: {
            'eventType': 'deveco-code/notice',
            'chunk': '',
            'jsonPayload': {
              'sourceProvider': 'deveco-code',
              'turnId': 'turn-dc',
              'message': 'DevEco Code 提示信息',
            },
          },
        ),
        const GatewayEvent(
          type: 'session-output',
          sessionId: 's-deveco',
          timestamp: '2026-11-27T11:00:05Z',
          payload: {
            'eventType': 'item/completed',
            'chunk': '',
            'jsonPayload': {
              'sourceProvider': 'deveco-code',
              'turnId': 'turn-dc',
              'item': {
                'id': 'dc-tool-1',
                'type': 'commandExecution',
                'toolType': 'shell',
                'title': '运行测试',
                'status': 'completed',
                'command': 'npm test',
                'exitCode': 0,
              },
            },
          },
        ),
      ],
    );

    final notice = messages.singleWhere(
      (message) => message.id == 'deveco-code-notice-2026-11-27T11:00:00Z',
    );
    expect(notice.type, 'system');
    expect(notice.text, 'DevEco Code 提示信息');
    final tool = messages.singleWhere((message) => message.id == 'dc-tool-1');
    expect(tool.type, 'command');
    expect(tool.command, 'npm test');
    expect(tool.exitCode, 0);
    expect(tool.isComplete, isTrue);
  });
}
