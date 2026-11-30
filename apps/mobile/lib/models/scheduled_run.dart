import '../l10n/app_text.dart';
import 'scheduled_task.dart';

class ScheduledRun {
  ScheduledRun.fromJson(Map<String, dynamic> json, {String? scheduleName})
    : data = Map.unmodifiable(json),
      scheduleName =
          scheduleName ??
          json['scheduleName']?.toString() ??
          AppText.current('定时任务');
  final Map<String, dynamic> data;
  final String scheduleName;
  String get id => data['id']?.toString() ?? '';
  String get scheduleId => data['scheduleId']?.toString() ?? '';
  String get status => data['status']?.toString() ?? '';
  String? get sessionId => data['sessionId'] as String?;
  String? get plannedAt => data['plannedAt'] as String?;
  String get summary => data['resultSummary']?.toString() ?? '';
  bool get active =>
      const ['queued', 'waiting_session', 'running'].contains(status);
}

class ScheduledRunDetails {
  ScheduledRunDetails.fromJson(
    Map<String, dynamic> json, {
    ScheduledRunDetails? previous,
  }) : run = ScheduledRun.fromJson(
         scheduleMap(json['run']),
         scheduleName: json['scheduleName'] as String?,
       ),
       data = Map.unmodifiable(json) {
    final sameRun = previous?.run.id == run.id;
    final result = scheduleMap(json['result']);
    content = sameRun && result['unchanged'] == true
        ? previous!.content
        : result['content']?.toString() ?? '';
    // 只有同一运行的相同修订响应才能复用正文和过程，不能串到下一次运行。
    entries = sameRun && json['historyUnchanged'] == true
        ? previous!.entries
        : scheduleObjects(json['entries']);
  }
  final ScheduledRun run;
  final Map<String, dynamic> data;
  late final String content;
  late final List<Map<String, dynamic>> entries;
  Map<String, dynamic> get result => scheduleMap(data['result']);
  Map<String, dynamic> get failure => scheduleMap(data['failure']);
  Map<String, dynamic> get search => scheduleMap(data['search']);
  String get source => result['source']?.toString() ?? 'empty';
  bool get truncated => result['truncated'] == true;
  String? get resultRevision => result['revision'] as String?;
  String? get historyRevision => data['historyRevision'] as String?;
  bool get refresh => data['refresh'] == true;
  bool get hasMore => data['hasMore'] == true;
  int? get nextBefore => (data['nextBeforeSequence'] as num?)?.toInt();
  List<Map<String, dynamic>> get notifications =>
      scheduleObjects(data['notifications']);
}

List<Map<String, dynamic>> scheduleObjects(Object? value) => value is List
    ? value.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
    : [];
