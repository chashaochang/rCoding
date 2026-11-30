import '../l10n/app_text.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';

ChatMessageModel? antigravityEventMessage(
  GatewayEvent event,
  Map<String, dynamic> payload,
) {
  final data = payload['jsonPayload'];
  if (data is! Map) return null;
  final eventType = payload['eventType']?.toString();
  if (eventType == 'antigravity/notice' || eventType == 'deveco-code/notice') {
    final prefix = eventType == 'deveco-code/notice'
        ? 'deveco-code-notice'
        : 'antigravity-notice';
    final isFocus = data['noticeKind']?.toString() == 'focus';
    return ChatMessageModel(
      id: '$prefix-${event.timestamp}',
      type: 'system',
      tag: AppText.current(isFocus ? '进度' : '提示'),
      eventType: isFocus ? 'focus' : 'notice',
      isComplete: true,
      text: data['message']?.toString() ?? '',
      timestamp: event.timestamp,
      turnId: data['turnId'] as String?,
    );
  }
  final item = data['item'];
  // deveco-code 与 antigravity 共用同一套 ACP 工具事件投影结构，走同一渲染分支。
  final sourceProvider = data['sourceProvider']?.toString();
  if ((sourceProvider != 'antigravity' && sourceProvider != 'deveco-code') ||
      item is! Map ||
      item['id'] is! String ||
      ![
        'item/started',
        'item/updated',
        'item/completed',
      ].contains(payload['eventType']) ||
      !['commandExecution', 'dynamicToolCall'].contains(item['type'])) {
    return null;
  }
  final details = <ChatMessageDetail>[];
  if (item['details'] is List) {
    for (final detail in (item['details'] as List).whereType<Map>()) {
      final ref = detail['content'] is Map
          ? (detail['content'] as Map)['contentRef'] as String?
          : null;
      details.add(
        ChatMessageDetail(
          title: AppText.current(detail['title']?.toString() ?? '详情'),
          body: detail['body']?.toString() ?? '',
          isDiff: detail['format'] == 'diff',
          filePath: detail['path']?.toString() ?? '',
          contentRef: detail['format'] == 'diff' ? null : ref,
          diffContentRef: detail['format'] == 'diff' ? ref : null,
        ),
      );
      if (detail['truncated'] == true) {
        details.add(
          ChatMessageDetail(
            title: AppText.current('提示'),
            body: AppText.current(
              ref != null ? '输出预览已截断，可加载完整内容' : '输出预览已截断，完整内容未保留',
            ),
          ),
        );
      }
    }
  } else if (item['output'] is String &&
      (item['output'] as String).isNotEmpty) {
    details.add(
      ChatMessageDetail(
        title: AppText.current('输出'),
        body: item['output'] as String,
      ),
    );
  }
  if (item['exitCode'] is int) {
    details.add(
      ChatMessageDetail(
        title: AppText.current('退出码'),
        body: '${item['exitCode']}',
      ),
    );
  }
  return ChatMessageModel(
    id: item['id'] as String,
    callId: item['id'] as String,
    type: 'command',
    eventType: 'tool-call',
    eventStatus: item['status'] as String?,
    toolType:
        item['toolType'] as String? ??
        (item['type'] == 'commandExecution' ? 'shell' : 'unknown'),
    command: item['command'] as String?,
    exitCode: item['exitCode'] as int?,
    text: item['title'] as String? ?? AppText.current('工具'),
    turnId: data['turnId'] as String?,
    timestamp: event.timestamp,
    isComplete: payload['eventType'] == 'item/completed',
    details: details,
  );
}
