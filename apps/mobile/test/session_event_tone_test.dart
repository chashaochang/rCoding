import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/services/session_event_tone.dart';

ChatMessageModel _message(Map<String, Object?> values) => ChatMessageModel(
  id: 'event',
  type: values['type'] as String? ?? 'command',
  text: values['text'] as String? ?? '正文 error warning 不影响状态',
  timestamp: '',
  isComplete: true,
  tag: values['tag'] as String?,
  eventType: values['eventType'] as String?,
  toolType: values['toolType'] as String?,
  eventStatus: values['eventStatus'] as String?,
  eventLevel: values['eventLevel'] as String?,
  command: values['command'] as String?,
  exitCode: values['exitCode'] as int?,
);

void main() {
  final cases = <Map<String, Object?>>[
    {'toolType': 'shell', 'command': 'git status', 'exitCode': 0},
    {'toolType': 'shell', 'command': '/bin/bash -lc "git status"'},
    {'toolType': 'shell', 'command': 'curl https://example.test'},
    {'toolType': 'shell', 'command': 'wget https://example.test'},
    {'toolType': 'shell', 'command': 'npm test', 'exitCode': 2},
    for (final command in [
      'rg needle file',
      'grep needle file',
      'diff a b',
      'git diff --quiet',
      'git diff --exit-code a b',
    ])
      {'toolType': 'shell', 'command': command, 'exitCode': 1},
    for (final command in [
      'rg x a; exit 1',
      'rg x a && false',
      'rg x a | false',
      'rg x a\nfalse',
      'rg x \$HOME',
      'git diff a b',
      '/bin/bash -lc "rg x a"',
      'rg ${'x' * 4096}',
    ])
      {'toolType': 'shell', 'command': command, 'exitCode': 1},
    {'toolType': 'shell', 'command': 'rg x a', 'exitCode': 2},
    {
      'toolType': 'shell',
      'command': 'rg x a',
      'exitCode': 1,
      'eventLevel': 'error',
    },
    {
      'toolType': 'shell',
      'command': 'rg x a',
      'exitCode': 1,
      'eventStatus': 'failed',
    },
    {'toolType': 'shell', 'exitCode': 7, 'eventStatus': 'cancelled'},
    {
      'toolType': 'shell',
      'exitCode': 7,
      'eventStatus': 'cancelled',
      'eventLevel': 'error',
    },
    {'toolType': 'shell', 'eventStatus': 'failed'},
    {'toolType': 'shell', 'eventStatus': 'unknown'},
    {'toolType': 'shell', 'eventLevel': 'warning', 'exitCode': 0},
    {'type': 'system', 'eventStatus': 'interrupted'},
    {'type': 'system', 'tag': 'error'},
    {'type': 'system', 'eventType': 'reasoning'},
    {'type': 'system', 'eventType': 'approval-requested'},
    for (final type in [
      'read',
      'write',
      'edit',
      'file-change',
      'search',
      'fetch',
      'subagent',
      'hook',
      'unknown',
    ])
      {'toolType': type},
    {'tag': 'Git'},
    {'tag': 'Curl'},
    {'tag': '代码变更'},
    {'tag': 'Code changes'},
    {'type': 'system'},
  ];

  test('App 与 Console 类型及异常规则逐项一致', () async {
    final module = File(
      '../../services/gateway/src/console-assets/console-session-event-tone.js',
    ).absolute.uri.toString();
    final result = await Process.run('node', [
      '--input-type=module',
      '-e',
      '''import {sessionEventStatus, sessionEventTone} from ${jsonEncode(module)};
const cases = JSON.parse(process.argv[1]);
console.log(JSON.stringify(cases.map(m => {
 const category = m.eventType?.startsWith('approval-') ? 'approval' : ['代码变更','Code changes'].includes(m.tag) ? 'file' : m.type === 'system' ? 'event' : 'command';
 const view = {...m, label:m.tag, kind:m.tag === 'error' ? 'error' : undefined};
 return {tone:sessionEventTone(view, category), status:sessionEventStatus(view)};
})));''',
      jsonEncode(cases),
    ]);
    expect(result.exitCode, 0, reason: '${result.stderr}');
    final console = jsonDecode(result.stdout as String) as List;
    for (var i = 0; i < cases.length; i++) {
      final expected = (console[i] as Map).cast<String, Object?>();
      final expectedStatus = (expected['status'] as Map?)
          ?.cast<String, Object?>();
      final message = _message(cases[i]);
      final tone = sessionEventTone(message);
      final status = sessionEventStatus(message);
      expect(
        tone == SessionEventTone.network ? 'shell' : tone.name,
        expected['tone'],
        reason: '${cases[i]}',
      );
      expect(status?.tone.name, expectedStatus?['tone'], reason: '${cases[i]}');
      expect(status?.exitCode, expectedStatus?['exitCode']);
    }
  });

  test('未知退出码不当成零或错误，copyWith保留结构化信息', () {
    final original = _message({
      'toolType': 'shell',
      'command': 'rg x a',
      'exitCode': 1,
      'eventStatus': 'failed',
    });
    final next = original.copyWith(text: '追加输出');
    expect(sessionEventStatus(next)?.tone, SessionEventTone.warning);
    expect(next.command, original.command);
    expect(sessionEventStatus(_message({})), isNull);
  });

  test('1万次分类不扫描100KB正文，大命令有界回退', () {
    final message = _message({
      'toolType': 'shell',
      'command': 'git status',
      'text': 'x' * 100000,
    });
    final watch = Stopwatch()..start();
    for (var i = 0; i < 10000; i++) {
      expect(sessionEventTone(message), SessionEventTone.git);
    }
    watch.stop();
    // 记录框架内耗时，不将共享机器的绝对耗时当作脆弱性能门禁。
    debugPrint(
      'event tone 10000 classifications: ${watch.elapsedMilliseconds} ms',
    );
    expect(
      sessionEventTone(
        _message({'toolType': 'shell', 'command': 'git ${'x' * 100000}'}),
      ),
      SessionEventTone.command,
    );
  });
}
