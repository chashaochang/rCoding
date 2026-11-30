class ScheduleRunResultModel {
  const ScheduleRunResultModel({
    required this.scheduleId,
    required this.scheduleRunId,
    required this.scheduleName,
    required this.status,
    required this.resultSummary,
    required this.content,
    this.executionSessionId,
    this.errorCode,
  });

  final String scheduleId;
  final String scheduleRunId;
  final String scheduleName;
  final String status;
  final String resultSummary;
  final String content;
  final String? executionSessionId;
  final String? errorCode;

  bool get hasExecutionSession =>
      executionSessionId != null && executionSessionId!.trim().isNotEmpty;

  bool get hasDetailedContent {
    final normalizedContent = content.trim();
    return normalizedContent.isNotEmpty &&
        normalizedContent != resultSummary.trim();
  }

  factory ScheduleRunResultModel.fromPayload(Map<String, dynamic> payload) {
    String? optionalText(String key) {
      final value = payload[key]?.toString().trim();
      return value == null || value.isEmpty ? null : value;
    }

    return ScheduleRunResultModel(
      scheduleId: payload['scheduleId']?.toString().trim() ?? '',
      scheduleRunId: payload['scheduleRunId']?.toString().trim() ?? '',
      scheduleName: payload['scheduleName']?.toString().trim() ?? '定时任务',
      status: payload['status']?.toString().trim() ?? '',
      resultSummary: payload['resultSummary']?.toString().trim() ?? '',
      content: payload['content']?.toString().trim() ?? '',
      executionSessionId: optionalText('executionSessionId'),
      errorCode: optionalText('errorCode'),
    );
  }
}
