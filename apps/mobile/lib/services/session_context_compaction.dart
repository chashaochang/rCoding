import '../l10n/app_text.dart';
import '../models/chat_message.dart';

const _nativeAdvisory =
    'Heads up: Long threads and multiple compactions can cause the model '
    'to be less accurate. Start a new thread when possible to keep '
    'threads small and targeted.';
const contextCompactionNote = '较长的对话和多次压缩可能影响回答准确性。需要时可新建会话。';

bool isContextCompactionAdvisory(String text) =>
    text.replaceAll(RegExp(r'\s+'), ' ').trim() == _nativeAdvisory;

ChatMessageModel contextCompactionMessage({
  required String id,
  required String timestamp,
  String status = 'completed',
  String? turnId,
  String? trigger,
  String? summary,
  String? summaryContentRef,
  bool summaryTruncated = false,
  int? tokensBefore,
  String? error,
}) {
  // 原生事件未说明触发来源时不推断“自动”；旧历史没有状态则表示已完成。
  final text = switch (status) {
    'running' => '正在压缩上下文…',
    'failed' => '上下文压缩失败',
    'cancelled' => '上下文压缩已中断',
    _ => trigger == 'auto' ? '上下文已自动压缩' : '上下文已压缩',
  };
  final detail = summary?.trim() ?? '';
  return ChatMessageModel(
    id: id,
    type: 'system',
    text: AppText.current(text),
    timestamp: timestamp,
    turnId: turnId,
    isComplete: status != 'running',
    tag: status == 'failed' ? 'error' : null,
    eventType: 'context/compaction/$status',
    eventStatus: status,
    details: [
      if (status == 'completed' && tokensBefore != null && tokensBefore >= 0)
        ChatMessageDetail(title: AppText.current('压缩前'), body: '$tokensBefore tokens'),
      if (status == 'completed')
        ChatMessageDetail(
          title: AppText.current('说明'),
          body: AppText.current(contextCompactionNote),
        ),
      if (detail.isNotEmpty && detail != text && detail != '上下文已压缩')
        ChatMessageDetail(
          title: AppText.current('压缩摘要'),
          contentRef: summaryContentRef,
          isMarkdown: true,
          body: detail.length > 4000 ? detail.substring(0, 4000) : detail,
        ),
      if (summaryTruncated)
        ChatMessageDetail(title: AppText.current('提示'), body: AppText.current(summaryContentRef == null
          ? '摘要预览已截断，完整内容未保留' : '摘要较长，已显示预览')),
      if (error?.isNotEmpty == true)
        ChatMessageDetail(
          title: AppText.current('失败原因'),
          body: error!.length > 2000 ? error.substring(0, 2000) : error,
        ),
    ],
  );
}
