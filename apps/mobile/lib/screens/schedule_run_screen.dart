import '../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../models/scheduled_run.dart';
import '../services/schedule_repository.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../widgets/schedules/schedule_auto_refresh.dart';
import '../widgets/schedules/schedule_navigation.dart';
import '../widgets/schedules/schedule_run_content.dart';
import '../widgets/schedules/schedule_ui.dart';
import '../widgets/schedules/schedule_layout.dart';

class ScheduleRunScreen extends StatefulWidget {
  const ScheduleRunScreen({
    super.key,
    required this.repository,
    required this.runId,
  });
  final ScheduleRepository repository;
  final String runId;
  @override
  State<ScheduleRunScreen> createState() => _ScheduleRunScreenState();
}

class _ScheduleRunScreenState extends State<ScheduleRunScreen> {
  ScheduledRunDetails? _details;
  bool _loading = false;
  String? _error;
  int _generation = 0;
  final Map<String, Map<String, dynamic>> _older = {};
  int? _before;
  bool _hasMore = false;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant ScheduleRunScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.runId != widget.runId ||
        oldWidget.repository != widget.repository) {
      _generation++;
      _details = null;
      _older.clear();
      _before = null;
      _loading = false;
      _load();
    }
  }

  Future<void> _load({bool more = false}) async {
    if (_loading || (more && (_before == null || _older.length >= 200))) return;
    final generation = _generation;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final details = await widget.repository.details(
        widget.runId,
        previous: more ? null : _details,
        before: more ? _before : null,
      );
      if (!mounted || generation != _generation) return;
      setState(() {
        if (more) {
          for (final item in details.entries) {
            _older[item['id'].toString()] = item;
          }
          _before = details.nextBefore;
          _hasMore = details.hasMore;
        } else {
          _details = details;
          if (_older.isEmpty) {
            _before = details.nextBefore;
            _hasMore = details.hasMore;
          }
        }
      });
    } catch (error) {
      if (mounted && generation == _generation) {
        setState(() => _error = scheduleError(error));
      }
    } finally {
      if (mounted && generation == _generation) {
        setState(() => _loading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final details = _details;
    final entries =
        {
          ..._older,
          if (details != null)
            for (final e in details.entries) e['id'].toString(): e,
        }.values.toList()..sort(
          (a, b) => ((a['sequence'] as num?) ?? 0).compareTo(
            (b['sequence'] as num?) ?? 0,
          ),
        );
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('执行详情')),
        actions: [
          IconButton(
            tooltip: AppText.current('刷新'),
            onPressed: _loading ? null : () => _load(),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: ScheduleAutoRefresh(
        enabled: details?.refresh ?? false,
        interval: const Duration(seconds: 3),
        onRefresh: () => _load(),
        child: SettingsPageBody(
          children: [
            if (_loading && details == null)
              const LinearProgressIndicator(minHeight: 2),
            if (_error != null)
              ScheduleHint(_error!, error: true, onRetry: () => _load()),
            if (details != null) ...[
              ScheduleRunContent(
                details: details,
                repository: widget.repository,
              ),
              if (details.run.sessionId != null &&
                  details.data['historyState'] != 'session_removed')
                OutlinedButton.icon(
                  onPressed: () => openScheduledSession(
                    context,
                    widget.repository,
                    details.run.sessionId!,
                  ),
                  icon: const Icon(Icons.forum_outlined),
                  label: Text(AppText.current('进入执行会话')),
                ),
              if (details.data['historyState'] == 'session_removed')
                ScheduleHint(AppText.current('执行会话已清理，仍可查看保留的结果。')),
              const SizedBox(height: 16),
              ScheduleDisclosure(
                key: ValueKey('schedule-process-${widget.runId}'),
                title: AppText.current('执行过程'),
                children: [
                  if (entries.isEmpty)
                    ScheduleHint(AppText.current('暂无可查看的过程记录。')),
                  for (final entry in entries)
                    ExpansionTile(
                      key: ValueKey('event-${entry['id']}'),
                      tilePadding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 8,
                      ),
                      childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
                      title: Text(
                        entry['title']?.toString() ?? AppText.current('执行事件'),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: ScheduleType.body(context),
                      ),
                      subtitle: Text(
                        scheduleTime(entry['timestamp'] as String?),
                        style: ScheduleType.meta(context),
                      ),
                      children: [
                        Align(
                          alignment: Alignment.centerLeft,
                          child: SelectableText(
                            entry['detail']?.toString() ??
                                AppText.current('无详细内容'),
                            style: ScheduleType.secondary(context),
                          ),
                        ),
                      ],
                    ),
                  if (_hasMore && _older.length < 200)
                    TextButton(
                      onPressed: _loading ? null : () => _load(more: true),
                      child: Text(AppText.current('加载更早过程')),
                    ),
                  if (_older.length >= 200)
                    ScheduleHint(
                      AppText.current('已显示最近 250 条过程，可进入执行会话查看更早内容。'),
                    ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
