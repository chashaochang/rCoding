import 'package:flutter/material.dart';
import '../../l10n/app_text.dart';
import '../../models/scheduled_run.dart';
import 'schedule_ui.dart';

String scheduleSearchSummary(Map<String, dynamic> search) {
  if (search['state'] == 'searched') {
    return scheduleLocalized(
      '已搜索 ${search['count'] ?? 0} 次，取得来源 ${search['successCount'] ?? 0} 次',
      'Searched ${search['count'] ?? 0} time(s), found sources ${search['successCount'] ?? 0} time(s)',
    );
  }
  if (search['state'] == 'reused') {
    return scheduleLocalized(
      '沿用本话题近期检索资料 ${search['reusedCount'] ?? 0} 份',
      'Using ${search['reusedCount'] ?? 0} recent search result(s) for this topic',
    );
  }
  return AppText.current(
    {
          'searching': '正在联网检索',
          'failed': '已尝试搜索，未取得可用来源',
          'disabled': '按要求未联网',
          'not_searched': '本次未调用搜索',
          'observed': '执行记录中有搜索调用，完整检索状态未知',
          'unknown': '历史记录不足，无法确认检索状态',
        }[search['state']] ??
        '',
  );
}

String scheduleFailureMessage(ScheduledRunDetails details) {
  final known = {
    'assistant_empty_response': '模型未返回回复内容，已尝试恢复一次。请稍后重试或切换模型。',
    'assistant_search_required': '模型没有执行所需的联网检索，请重试或切换支持工具调用的模型。',
    'assistant_search_failed': '未取得可核验的搜索资料，请调整查询内容后重试。',
  }[details.failure['code']];
  if (known != null) return AppText.current(known);
  final message = details.failure['message']?.toString() ?? '';
  if (message.isNotEmpty) return message;
  return (details.run.data['errorCode']?.toString() ?? '').isNotEmpty
      ? AppText.current('本次执行遇到问题，可查看执行过程或进入会话处理。')
      : '';
}

class ScheduleRunDiagnostics extends StatelessWidget {
  const ScheduleRunDiagnostics({super.key, required this.details});
  final ScheduledRunDetails details;

  @override
  Widget build(BuildContext context) {
    final message = scheduleFailureMessage(details);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (message.isNotEmpty) ScheduleHint(message, error: true),
        if (details.search.isNotEmpty)
          ScheduleHint(scheduleSearchSummary(details.search)),
      ],
    );
  }
}
