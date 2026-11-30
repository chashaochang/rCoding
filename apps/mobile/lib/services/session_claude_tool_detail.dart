import 'dart:convert';

import '../l10n/app_text.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import 'session_tool_type.dart';
import '../models/agent_timeline_item.dart';
import 'agent_timeline_message_mapper.dart';

ChatMessageModel? claudeToolDetailMessage(
  GatewayEvent event,
  Map<String, dynamic> payload,
) {
  final eventType = payload['eventType']?.toString();
  final data = payload['jsonPayload'];
  if (data is! Map) return null;
  final item = data['item'];
  if (item is! Map || !['item/started', 'item/completed'].contains(eventType)) {
    return null;
  }
  final timeline = item['timelineItem'];
  if (data['sourceProvider'] == 'claude-code' && timeline is Map) {
    // 新记录与主会话共用结构化工具/文字展示，旧记录继续走下方兼容分支。
    final messages = const AgentTimelineMessageMapper().mapTimelineItems([
      AgentTimelineItem.fromJson(Map<String, dynamic>.from(timeline)),
    ]);
    if (messages.isNotEmpty) return messages.first;
  }
  final shell = item['type'] == 'commandExecution';
  if (item['type'] != 'claudeTool' &&
      !(shell && data['sourceProvider'] == 'claude-code')) {
    return null;
  }
  final id = item['id']?.toString().trim() ?? '';
  if (id.isEmpty) return null;
  final rawStatus = item['status']?.toString();
  final status = ['failed', 'cancelled', 'interrupted'].contains(rawStatus)
      ? rawStatus!
      : eventType == 'item/started'
      ? 'running'
      : 'completed';
  final label = AppText.current(switch (status) {
    'running' => '执行中',
    'failed' => '执行失败',
    'cancelled' => '已取消',
    'interrupted' => '已中断',
    _ => '已完成',
  });
  final name = shell
      ? AppText.current('命令')
      : item['toolName']?.toString() ?? AppText.current('工具');
  String text(dynamic value) => value is String
      ? value
      : value == null
      ? ''
      : const JsonEncoder.withIndent('  ').convert(value);
  final input = text(shell ? item['command'] : item['input']);
  final output = text(shell ? item['aggregatedOutput'] : item['output']);
  // 保持 SDK tool_use ID，开始与完成复用同一张卡；未知退出码不按成功处理。
  return ChatMessageModel(
    id: id,
    type: 'command',
    tag: name,
    text: '$name · $label',
    timestamp: event.timestamp,
    isComplete: status != 'running',
    eventType: eventType,
    turnId: data['turnId']?.toString(),
    // 旧 Claude 卡片 id 本身就是 SDK tool_use ID；有显式原生 callId 时优先保留。
    callId:
        item['callId'] is String && (item['callId'] as String).trim().isNotEmpty
        ? (item['callId'] as String).trim()
        : id,
    agentLaunch:
        !shell &&
        const {
          'task',
          'agent',
          'subagent',
          'spawnagent',
        }.contains(item['toolName']?.toString().trim().toLowerCase()),
    toolType: shell ? 'shell' : normalizeSessionToolType(item['toolName']),
    eventStatus: status,
    eventLevel: item['level'] is String ? item['level'] as String : null,
    command: shell && item['command'] is String
        ? item['command'] as String
        : item['input'] is Map && (item['input'] as Map)['command'] is String
        ? (item['input'] as Map)['command'] as String
        : null,
    exitCode: item['exitCode'] is int ? item['exitCode'] as int : null,
    details: [
      ChatMessageDetail(title: AppText.current('状态'), body: label),
      ChatMessageDetail(
        title: AppText.current(shell ? '命令' : '输入'),
        body: input.isEmpty ? AppText.current('无输入') : input,
      ),
      ChatMessageDetail(
        title: AppText.current('输出'),
        body: output.isEmpty
            ? AppText.current(status == 'running' ? '等待输出' : '无输出')
            : output,
      ),
      if (shell)
        ChatMessageDetail(
          title: AppText.current('退出码'),
          body: item['exitCode'] is int
              ? item['exitCode'].toString()
              : AppText.current('未知'),
        ),
    ],
  );
}
