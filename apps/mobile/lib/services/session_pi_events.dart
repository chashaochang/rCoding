import '../l10n/app_text.dart';
import '../models/chat_message.dart';
import 'session_tool_type.dart';

/// Pi 累计工具快照直接替换，不能拼接为增量或推断未知退出码为零。
ChatMessageModel? piEventMessage(
  String eventType,
  Map<String, dynamic> data,
  String timestamp,
) {
  final turnId = data['turnId']?.toString();
  if (eventType == 'pi-agent/toolSnapshot') {
    final status = data['status'];
    final label = status == 'inProgress'
        ? '执行中'
        : status == 'failed'
        ? '执行失败'
        : status == 'cancelled'
        ? '已取消'
        : '执行完成';
    final command = data['command']?.toString() ?? '';
    final path = data['path']?.toString() ?? '';
    return ChatMessageModel(
      id: 'pi-tool-$turnId-${data['itemId']}',
      type: 'command',
      tag: data['toolName']?.toString() ?? AppText.current('工具'),
      text: '${AppText.current(label)}：${command.isNotEmpty ? command : path}',
      timestamp: timestamp,
      isComplete: status != 'inProgress',
      eventType: eventType,
      turnId: turnId,
      toolType: normalizeSessionToolType(data['toolName']),
      eventStatus: status?.toString(),
      eventLevel: data['level'] is String ? data['level'] as String : null,
      command: data['command'] is String ? data['command'] as String : null,
      exitCode: data['exitCode'] is int ? data['exitCode'] as int : null,
      details: [
        if (command.isNotEmpty)
          ChatMessageDetail(title: AppText.current('命令'), body: command),
        if (path.isNotEmpty)
          ChatMessageDetail(title: AppText.current('路径'), body: path),
        ChatMessageDetail(
          title: AppText.current('输出'),
          body: (data['output']?.toString() ?? '').isEmpty
              ? AppText.current('暂无输出')
              : data['output'].toString(),
          contentRef: data['outputContent'] is Map
              ? (data['outputContent'] as Map)['contentRef'] as String?
              : null,
        ),
        if (data['outputTruncated'] == true)
          ChatMessageDetail(
            title: AppText.current('提示'),
            body: AppText.current(
              data['outputContent'] is Map
                  ? '输出预览已截断，可加载完整内容'
                  : '输出预览已截断，完整内容未保留',
            ),
          ),
        if (data['toolName'] == 'bash' && status != 'inProgress')
          ChatMessageDetail(
            title: AppText.current('退出码'),
            body: data['exitCode']?.toString() ?? AppText.current('未知'),
          ),
        if (data['fileChangeKind'] == 'created' ||
            data['fileChangeKind'] == 'unchanged')
          ChatMessageDetail(
            title: AppText.current('代码变更'),
            body: AppText.current(
              data['fileChangeKind'] == 'created' ? '新建文件' : '文件内容未变化',
            ),
          ),
        if (data['diffUnavailable'] == true)
          ChatMessageDetail(
            title: AppText.current('提示'),
            body: AppText.current('文件已写入，无法提供可靠差异'),
          ),
        if (data['fileChanged'] == true)
          ChatMessageDetail(
            title: AppText.current('代码变更'),
            isDiff:
                data['diffFormat'] == 'unified' &&
                (data['diff']?.toString() ?? '').isNotEmpty,
            filePath: path,
            diffContentRef: data['diffContent'] is Map
                ? (data['diffContent'] as Map)['contentRef'] as String?
                : null,
            body: (data['diff']?.toString() ?? '').isEmpty
                ? AppText.current('文件已写入，可在工作区查看')
                : data['diff'].toString(),
          ),
        if (data['fileChanged'] == true && data['diffTruncated'] == true)
          ChatMessageDetail(
            title: AppText.current('提示'),
            body: AppText.current('差异预览已截断'),
          ),
      ],
    );
  }
  if (eventType == 'pi-agent/retryStatus') {
    return ChatMessageModel(
      id: 'pi-retry-$turnId',
      type: 'system',
      text: AppText.current(
        data['status'] == 'running'
            ? '正在重试请求'
            : data['status'] == 'completed'
            ? '重试成功'
            : data['status'] == 'cancelled'
            ? '重试已取消'
            : '重试失败',
      ),
      timestamp: timestamp,
      isComplete: data['status'] != 'running',
      eventStatus: data['status']?.toString(),
      eventLevel: data['level'] is String ? data['level'] as String : null,
      eventType: eventType,
      turnId: turnId,
    );
  }
  return null;
}

/// 终态缺失时只关闭已加载的待处理卡片，保留正文与详情，不推断执行成功。
ChatMessageModel? interruptPiEventMessage(
  ChatMessageModel message,
  String status,
) {
  if (message.isComplete) return null;
  final text = switch (message.eventType) {
    'pi-agent/toolSnapshot' => message.text.replaceFirst(
      AppText.current('执行中'),
      AppText.current('已取消'),
    ),
    'pi-agent/inputStatus' => AppText.current('输入未处理，已取消'),
    'pi-agent/retryStatus' => AppText.current(
      status == 'cancelled' ? '重试已取消' : '重试失败',
    ),
    'item/reasoning/textDelta' || 'item/reasoning/summaryTextDelta' =>
      AppText.current(
        status == 'cancelled' ? '思考已中断' : '思考未完成',
      ),
    _ => null,
  };
  return text == null
      ? null
      : message.copyWith(
          text: text,
          isComplete: true,
          eventStatus: message.eventType == 'pi-agent/toolSnapshot' ||
                  message.eventType == 'pi-agent/inputStatus' ||
                  status == 'cancelled'
              ? 'cancelled'
              : 'failed',
        );
}
