import '../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../models/scheduled_task.dart';
import '../models/scheduled_run.dart';
import '../services/schedule_repository.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../widgets/schedules/schedule_ui.dart';
import '../widgets/schedules/schedule_layout.dart';
import '../widgets/schedules/schedule_picker_sheet.dart';
import '../widgets/schedules/schedule_auto_refresh.dart';
import 'schedule_editor_screen.dart';
import 'schedule_run_screen.dart';

class ScheduleTaskScreen extends StatefulWidget {
  const ScheduleTaskScreen({
    super.key,
    required this.repository,
    required this.taskId,
  });
  final ScheduleRepository repository;
  final String taskId;
  @override
  State<ScheduleTaskScreen> createState() => _ScheduleTaskScreenState();
}

class _ScheduleTaskScreenState extends State<ScheduleTaskScreen> {
  ScheduledTask? _task;
  List<ScheduledRun> _runs = [];
  bool _loading = false;
  bool _acting = false;
  String? _error;
  int _offset = 0;
  int _total = 0;
  int _generation = 0;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant ScheduleTaskScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.taskId != widget.taskId ||
        oldWidget.repository != widget.repository) {
      _generation++;
      _task = null;
      _runs = [];
      _loading = false;
      _acting = false;
      _load();
    }
  }

  Future<void> _load({bool more = false}) async {
    if (_loading || _acting) return;
    final generation = _generation;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final task = more ? _task! : await widget.repository.task(widget.taskId);
      final page = await widget.repository.runs(
        scheduleId: widget.taskId,
        offset: more ? _offset : 0,
      );
      if (!mounted || generation != _generation) return;
      setState(() {
        _task = task;
        _runs = more
            ? [
                ..._runs,
                ...page.items.where((r) => !_runs.any((p) => p.id == r.id)),
              ]
            : page.items;
        _offset = page.offset + page.items.length;
        _total = page.total;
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

  Future<void> _act(String action) async {
    if (_acting || _loading || _task == null) return;
    final task = _task!;
    setState(() => _acting = true);
    try {
      if (action == 'delete' || action == 'run-once') {
        final ok = await confirmSchedule(
          context,
          action == 'delete'
              ? AppText.current('删除任务？')
              : AppText.current('立即执行？'),
          action == 'delete'
              ? AppText.current('后续不再定时执行。正在执行的会话不会因此中断，历史结果仍可查看。')
              : scheduleLocalized(
                  '将额外执行一次「${task.name}」，不会改变原定时规则。',
                  'Run “${task.name}” once now without changing its schedule.',
                ),
          destructive: action == 'delete',
        );
        if (!ok || !mounted) return;
      }
      if (action == 'run-once') {
        final run = await widget.repository.runNow(task);
        if (!mounted) return;
        await Navigator.push<void>(
          context,
          MaterialPageRoute(
            builder: (_) =>
                ScheduleRunScreen(repository: widget.repository, runId: run.id),
          ),
        );
      } else {
        await widget.repository.change(task, action);
        if (!mounted) return;
        if (action == 'delete') {
          Navigator.pop(context);
          return;
        }
      }
      if (mounted) {
        setState(() => _acting = false);
        await _load();
      }
    } catch (error) {
      if (mounted) setState(() => _error = scheduleError(error, writing: true));
    } finally {
      if (mounted) setState(() => _acting = false);
    }
  }

  Future<void> _edit() async {
    await Navigator.push<ScheduledTask>(
      context,
      MaterialPageRoute(
        builder: (_) =>
            ScheduleEditorScreen(repository: widget.repository, task: _task),
      ),
    );
    if (mounted) await _load();
  }

  Future<void> _showActions() async {
    final task = _task;
    if (task == null || _acting || _loading) return;
    final action = await chooseScheduleValue(
      context,
      title: AppText.current('任务操作'),
      choices: {
        'refresh': AppText.current('刷新'),
        task.status == 'active' ? 'pause' : 'resume': task.status == 'active'
            ? AppText.current('暂停任务')
            : AppText.current('恢复任务'),
        'delete': AppText.current('删除任务'),
      },
      selected: '',
      destructiveValues: const {'delete'},
    );
    if (!mounted || action == null) return;
    if (action == 'refresh') {
      await _load();
    } else {
      await _act(action);
    }
  }

  @override
  Widget build(BuildContext context) {
    final task = _task;
    final input = task?.editableInput() ?? {};
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('任务详情')),
        actions: [
          IconButton(
            tooltip: AppText.current('编辑任务'),
            onPressed: task == null || _loading || _acting ? null : _edit,
            icon: const Icon(Icons.edit_outlined),
          ),
          IconButton(
            tooltip: AppText.current('任务操作'),
            onPressed: task == null || _loading || _acting
                ? null
                : _showActions,
            icon: const Icon(Icons.more_horiz_rounded),
          ),
        ],
      ),
      body: ScheduleAutoRefresh(
        enabled: _runs.length <= 50 && !_acting,
        onRefresh: () => _load(),
        child: SettingsPageBody(
          onRefresh: () => _load(),
          children: [
            if (_loading) const LinearProgressIndicator(minHeight: 2),
            if (_error != null)
              ScheduleHint(_error!, error: true, onRetry: () => _load()),
            if (task != null) ...[
              ScheduleSection(
                children: [
                  Text(task.name, style: ScheduleType.title(context)),
                  const SizedBox(height: 8),
                  ScheduleStatus(task.status),
                  const SizedBox(height: 16),
                  if (task.status == 'active') ...[
                    Text(
                      scheduleLocalized(
                        '下次执行 ${scheduleTime(task.nextRunAt)}',
                        'Next run ${scheduleTime(task.nextRunAt)}',
                      ),
                      style: ScheduleType.section(context),
                    ),
                    const SizedBox(height: 6),
                  ],
                  Text(
                    scheduleRule(task.trigger),
                    style: ScheduleType.secondary(context),
                  ),
                  if (task.status == 'paused')
                    ScheduleHint(AppText.current('暂停只影响后续调度，正在执行的会话会继续。')),
                  const SizedBox(height: 20),
                  FilledButton.icon(
                    onPressed: _acting || _loading
                        ? null
                        : () => _act('run-once'),
                    icon: const Icon(Icons.play_arrow_rounded, size: 20),
                    label: Text(AppText.current('立即执行')),
                  ),
                ],
              ),
              ScheduleSection(
                title: AppText.current('任务内容'),
                children: [
                  SelectableText(
                    task.prompt,
                    style: ScheduleType.body(context),
                  ),
                ],
              ),
              ScheduleSection(
                title: AppText.current('执行记录'),
                children: [
                  if (_runs.isEmpty && !_loading)
                    ScheduleHint(AppText.current('这项任务还没有执行记录。')),
                  for (final run in _runs)
                    ScheduleRunTile(
                      run: run,
                      nested: true,
                      onTap: () async {
                        await Navigator.push<void>(
                          context,
                          MaterialPageRoute(
                            builder: (_) => ScheduleRunScreen(
                              repository: widget.repository,
                              runId: run.id,
                            ),
                          ),
                        );
                        if (mounted) await _load();
                      },
                    ),
                  if (_offset < _total)
                    TextButton(
                      onPressed: _loading ? null : () => _load(more: true),
                      child: Text(AppText.current('加载更多记录')),
                    ),
                ],
              ),
              ScheduleDisclosure(
                title: AppText.current('执行配置'),
                children: [
                  Text(switch (task.mode) {
                    'development' => AppText.current('开发任务'),
                    'heartbeat' => AppText.current('会话巡检'),
                    _ => AppText.current('助手任务'),
                  }, style: ScheduleType.body(context)),
                  const SizedBox(height: 8),
                  Text(
                    '${input['providerDisplayName'] ?? AppText.current('继承会话')} · ${input['model'] ?? AppText.current('继承会话')}',
                    style: ScheduleType.secondary(context),
                  ),
                  if (input['workspacePath'] != null)
                    ScheduleHint(
                      scheduleLocalized(
                        '工作目录 ${input['workspacePath']}',
                        'Workspace ${input['workspacePath']}',
                      ),
                    ),
                  if (input['targetSessionId'] != null)
                    ScheduleHint(
                      scheduleLocalized(
                        '目标会话 ${input['targetSessionId']}',
                        'Target session ${input['targetSessionId']}',
                      ),
                    ),
                  const SizedBox(height: 16),
                  Text(
                    AppText.current('通知'),
                    style: ScheduleType.section(context),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    (input['notificationChannelIds'] as List? ?? []).isEmpty
                        ? AppText.current('仅保留执行记录')
                        : (input['notificationChannels'] as List? ??
                                  input['notificationChannelIds'] as List)
                              .map((e) => e is Map ? e['name'] : e)
                              .join('、'),
                    style: ScheduleType.secondary(context),
                  ),
                  ScheduleHint(AppText.current('列表时间按手机本地时区显示。')),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
