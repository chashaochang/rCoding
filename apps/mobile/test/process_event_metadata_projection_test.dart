import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_context_compaction.dart';
import 'package:remote_vibecoding_mobile/services/session_event_tone.dart';
import 'package:remote_vibecoding_mobile/services/session_tool_type.dart';

const _mapper = SessionEventMessageMapper();
GatewayEvent _event(String type, Map<String, dynamic> data) => GatewayEvent(
  type: 'session-output',
  timestamp: '2026-10-30T00:00:00Z',
  payload: {
    'eventType': type,
    'jsonPayload': {'turnId': 'turn', ...data},
  },
);
List<ChatMessageModel> _events(List<GatewayEvent> events) =>
    _mapper.applyEvents(currentMessages: const [], events: events);
AgentTimelineItem _timeline(String kind, Map<String, dynamic> data) =>
    AgentTimelineItem.fromJson({
      'itemId': 'item',
      'sessionId': 'session',
      'kind': kind,
      'createdAt': '2026-10-30T00:00:00Z',
      ...data,
    });

void main() {
  const timeline = AgentTimelineMessageMapper();

  test('真实Timeline与PI failed加rg退出1跨层投影为Warning', () {
    final message = timeline.mapTimelineItems([
      _timeline('tool-call', {
        'name': 'Bash',
        'status': 'failed',
        'detail': {'type': 'shell', 'command': 'rg absent', 'exitCode': 1},
      }),
    ]).single;
    expect(message.tag, 'Bash');
    expect(sessionEventStatus(message)?.tone, SessionEventTone.warning);
    for (final name in ['Bash', 'bash']) {
      final pi = _events([
        _event('pi-agent/toolSnapshot', {
          'itemId': 'pi',
          'toolName': name,
          'command': 'rg absent',
          'status': 'failed',
          'exitCode': 1,
        }),
      ]).single;
      expect(pi.toolType, 'shell');
      expect(sessionEventStatus(pi)?.tone, SessionEventTone.warning);
    }
  });

  test('工具名只由稳定协议映射，不从自定义名称猜类型', () {
    for (final entry in {
      'Read': 'read',
      'Write': 'write',
      'Edit': 'edit',
      'Grep': 'search',
      'Glob': 'search',
      'WebFetch': 'fetch',
      'Task': 'subagent',
      'Agent': 'subagent',
    }.entries) {
      expect(normalizeSessionToolType(entry.key), entry.value);
      final pi = _events([
        _event('pi-agent/toolSnapshot', {
          'itemId': 'pi',
          'toolName': entry.key,
          'status': 'completed',
        }),
      ]).single;
      expect(pi.toolType, entry.value);
    }
    expect(normalizeSessionToolType('custom_bash_error'), isNull);
    expect(normalizeSessionToolType('bash' * 10000), isNull);
  });

  test('copyWith增量保留字段，完整快照可清除旧字段且不访问详情', () {
    const message = ChatMessageModel(
      id: 'item',
      type: 'command',
      text: '正文',
      timestamp: '',
      isComplete: false,
      eventType: 'tool-call',
      toolType: 'shell',
      eventStatus: 'running',
      eventLevel: 'warning',
      command: 'rg absent',
      exitCode: 1,
      details: [_UnreadableDetail()],
    );
    final delta = message.copyWith(text: '新正文');
    expect(delta.toolType, 'shell');
    expect(delta.eventStatus, 'running');
    expect(delta.eventLevel, 'warning');
    expect(delta.command, 'rg absent');
    expect(delta.exitCode, 1);
    final completed = delta.copyWith(
      replaceEventMetadata: true,
      eventStatus: 'completed',
    );
    expect(completed.eventStatus, 'completed');
    expect(completed.eventLevel, isNull);
    expect(completed.exitCode, isNull);
    expect(completed.command, isNull);
    expect(completed.toolType, isNull);
  });

  test('Timeline所有工具类型、原始命令与整数退出码保留，不从正文推导级别', () {
    final output = 'ERROR exit code 9\n' * 100000;
    for (final type in [
      'shell',
      'read',
      'write',
      'edit',
      'search',
      'fetch',
      'subagent',
      'hook',
      'file-change',
      'plain-text',
    ]) {
      final message = timeline.mapTimelineItems([
        _timeline('tool-call', {
          'status': 'failed',
          'detail': {
            'type': type,
            'command': 'rg absent',
            'exitCode': 1,
            'output': output,
          },
        }),
      ]).single;
      expect(message.toolType, type);
      expect(message.command, 'rg absent');
      expect(message.exitCode, 1);
      expect(message.eventStatus, 'failed');
      expect(message.eventLevel, isNull);
    }
  });

  test('Timeline完成替换旧元数据，非整数退出码保持未知', () {
    final initial = timeline.mapTimelineItems([
      _timeline('tool-call', {
        'status': 'running',
        'detail': {'type': 'shell', 'command': 'old', 'exitCode': 7},
      }),
    ]);
    for (final value in [null, '1', 1.0, true]) {
      final completed = timeline.mergeTimelineItems(initial, [
        _timeline('tool-call', {
          'status': 'completed',
          'detail': {'type': 'shell', 'exitCode': value},
        }),
      ]).single;
      expect(completed.command, isNull);
      expect(completed.exitCode, isNull);
      expect(completed.eventStatus, 'completed');
    }
  });

  test('Timeline reasoning保持assistant分组，通知级别和错误可识别', () {
    final reasoning = timeline.mapTimelineItems([
      _timeline('reasoning', {'status': 'streaming', 'text': '思考正文'}),
    ]).single;
    expect(reasoning.type, 'assistant');
    expect(reasoning.eventType, 'timeline/reasoning');
    expect(reasoning.eventStatus, 'streaming');
    for (final level in ['info', 'warning']) {
      final message = timeline.mapTimelineItems([
        _timeline('notification', {'level': level, 'message': '通知'}),
      ]).single;
      expect(message.eventLevel, level);
      expect(message.eventType, 'timeline/notification');
    }
    expect(
      timeline
          .mapTimelineItems([
            _timeline('error', {'message': '错误'}),
          ])
          .single
          .eventLevel,
      'error',
    );
  });

  test('Codex开始和输出增量保留工具信息，完成更新并忽略迟到增量', () {
    final messages = _events([
      _event('item/started', {
        'item': {
          'id': 'cmd',
          'type': 'commandExecution',
          'command': 'rg absent',
          'status': 'inProgress',
        },
      }),
      _event('item/commandExecution/outputDelta', {
        'itemId': 'cmd',
        'delta': 'ERROR exit code 9',
      }),
    ]);
    expect(messages.single.toolType, 'shell');
    expect(messages.single.command, 'rg absent');
    expect(messages.single.eventStatus, 'inProgress');
    expect(messages.single.exitCode, isNull);
    expect(messages.single.eventLevel, isNull);
    final completed = _mapper
        .applyEvents(
          currentMessages: messages,
          events: [
            _event('item/completed', {
              'item': {
                'id': 'cmd',
                'type': 'commandExecution',
                'command': 'rg absent',
                'status': 'failed',
                'exitCode': 1,
              },
            }),
            _event('item/commandExecution/outputDelta', {
              'itemId': 'cmd',
              'delta': 'late',
            }),
          ],
        )
        .single;
    expect(completed.eventStatus, 'failed');
    expect(completed.exitCode, 1);
    expect(completed.eventLevel, isNull);
    expect(completed.turnId, 'turn');
    expect(completed.isComplete, isTrue);
  });

  test('Codex完整快照不遗留旧level/command/exitCode，文件变更带类型状态', () {
    final initial = _events([
      _event('item/started', {
        'item': {
          'id': 'cmd',
          'type': 'commandExecution',
          'command': 'old',
          'exitCode': 7,
          'level': 'error',
        },
      }),
    ]);
    for (final value in [null, '1', 1.0, true]) {
      final completed = _mapper
          .applyEvent(
            currentMessages: initial,
            event: _event('item/completed', {
              'item': {
                'id': 'cmd',
                'type': 'commandExecution',
                'exitCode': value,
              },
            }),
          )
          .single;
      expect(completed.exitCode, isNull);
      expect(completed.command, isNull);
      expect(completed.eventLevel, isNull);
      expect(completed.eventStatus, 'completed');
    }
    final change = _events([
      _event('item/started', {
        'item': {'id': 'file', 'type': 'fileChange'},
      }),
      _event('item/completed', {
        'item': {
          'id': 'file',
          'type': 'fileChange',
          'status': 'failed',
          'changes': [],
        },
      }),
    ]).single;
    expect(change.toolType, 'file-change');
    expect(change.eventStatus, 'failed');
  });

  test('Claude和PI工具快照严格保留协议字段，不把非零退出码制造成error', () {
    for (final value in [1, '1', 1.0, null]) {
      for (final type in ['claudeTool', 'commandExecution']) {
        final message = _events([
          _event('item/completed', {
            'sourceProvider': 'claude-code',
            'item': {
              'id': 'claude',
              'type': type,
              'toolName': 'Read',
              'status': 'failed',
              'command': 'rg absent',
              'input': {'command': 'rg absent'},
              'exitCode': value,
            },
          }),
        ]).single;
        expect(message.toolType, type == 'claudeTool' ? 'read' : 'shell');
        expect(message.command, 'rg absent');
        expect(message.eventStatus, 'failed');
        expect(message.exitCode, value is int ? value : null);
        expect(message.eventLevel, isNull);
      }
      final pi = _events([
        _event('pi-agent/toolSnapshot', {
          'itemId': 'pi',
          'toolName': 'bash',
          'command': 'rg absent',
          'status': 'failed',
          'exitCode': value,
        }),
      ]).single;
      expect(pi.toolType, 'shell');
      expect(pi.command, 'rg absent');
      expect(pi.eventStatus, 'failed');
      expect(pi.exitCode, value is int ? value : null);
      expect(pi.eventLevel, isNull);
    }
  });

  test('专用思考、压缩、重试、输入和告警状态不用详情反推', () {
    final reasoning = _events([
      _event('item/reasoning/textDelta', {'itemId': 'reason', 'delta': '思考'}),
      _event('item/reasoning/completed', {
        'itemId': 'reason',
        'status': 'cancelled',
      }),
    ]).single;
    expect(reasoning.eventStatus, 'cancelled');
    expect(reasoning.eventType, 'item/reasoning/completed');
    expect(
      contextCompactionMessage(
        id: 'compact',
        timestamp: '',
        status: 'failed',
      ).eventStatus,
      'failed',
    );
    for (final type in ['pi-agent/retryStatus', 'pi-agent/inputStatus']) {
      final message = _events([
        _event(type, {'inputId': 'input', 'status': 'failed'}),
      ]).single;
      expect(message.eventStatus, 'failed');
    }
    for (final type in ['warning', 'error']) {
      expect(
        _events([
          _event(type, {'message': '正文'}),
        ]).single.eventLevel,
        type,
      );
    }
  });
}

// 如果元数据复制开始扫描details，这个测试直接失败，而不是依赖机器速度阈值。
class _UnreadableDetail extends ChatMessageDetail {
  const _UnreadableDetail() : super(title: '', body: '');
  @override
  String get body => throw StateError('结构化元数据不得读取正文');
}
