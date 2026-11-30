import '../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../models/scheduled_task.dart';
import '../models/scheduled_run.dart';
import '../services/schedule_repository.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/schedules/schedule_auto_refresh.dart';
import '../widgets/schedules/schedule_ui.dart';
import '../widgets/schedules/schedule_layout.dart';
import '../widgets/schedules/schedule_picker_sheet.dart';
import '../theme/app_theme_tokens.dart';
import 'schedule_task_screen.dart';
import 'schedule_run_screen.dart';
import 'schedule_editor_screen.dart';

class SchedulesScreen extends StatefulWidget {
  const SchedulesScreen({super.key, required this.repository});
  final ScheduleRepository repository;
  @override
  State<SchedulesScreen> createState() => _SchedulesScreenState();
}

class _SchedulesScreenState extends State<SchedulesScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabController;
  int _tab = 0;
  int _generation = 0;
  bool _loading = false;
  String? _error;
  String _filter = '';
  String _search = '';
  final _searchController = TextEditingController();
  List<ScheduledTask> _tasks = [];
  List<ScheduledRun> _runs = [];
  int _total = 0;
  int _nextOffset = 0;
  final _scroll = ScrollController();
  final Map<int, _ScheduleTabSnapshot> _tabs = {};
  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 2, vsync: this);
    _load();
  }

  @override
  void didUpdateWidget(covariant SchedulesScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.repository != widget.repository) {
      _tabs.clear();
      _filter = '';
      _search = '';
      _searchController.clear();
      _reset();
    }
  }

  void _reset() {
    _tabs.remove(_tab);
    _generation++;
    _loading = false;
    _tasks = [];
    _runs = [];
    _nextOffset = 0;
    if (_scroll.hasClients) _scroll.jumpTo(0);
    _load();
  }

  void _switchTab(int tab) {
    if (tab == _tab) return;
    if (!_loading && _error == null) {
      _tabs[_tab] = _ScheduleTabSnapshot(
        _tasks,
        _runs,
        _filter,
        _search,
        _total,
        _nextOffset,
        _scroll.hasClients ? _scroll.offset : 0,
      );
    }
    final saved = _tabs[tab];
    setState(() {
      _generation++;
      _loading = false;
      _error = null;
      _tab = tab;
      _tasks = saved?.tasks ?? [];
      _runs = saved?.runs ?? [];
      _filter = saved?.filter ?? '';
      _search = saved?.search ?? '';
      _searchController.text = _search;
      _total = saved?.total ?? 0;
      _nextOffset = saved?.nextOffset ?? 0;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _tab == tab && _scroll.hasClients) {
        _scroll.jumpTo(
          (saved?.position ?? 0).clamp(0, _scroll.position.maxScrollExtent),
        );
      }
    });
    if (saved == null) _load();
  }

  Future<void> _load({bool more = false}) async {
    if (_loading) return;
    final generation = _generation;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final offset = more ? _nextOffset : 0;
      if (_tab == 0) {
        final page = await widget.repository.tasks(
          offset: offset,
          status: _filter,
          search: _search,
        );
        if (!mounted || generation != _generation) return;
        setState(() {
          _tasks = more
              ? {
                  ...{for (final t in _tasks) t.id: t},
                  ...{for (final t in page.items) t.id: t},
                }.values.toList()
              : page.items;
          _total = page.total;
          _nextOffset = page.offset + page.items.length;
        });
      } else {
        final page = await widget.repository.runs(
          offset: offset,
          status: _filter,
        );
        if (!mounted || generation != _generation) return;
        setState(() {
          _runs = more
              ? {
                  ...{for (final r in _runs) r.id: r},
                  ...{for (final r in page.items) r.id: r},
                }.values.toList()
              : page.items;
          _total = page.total;
          _nextOffset = page.offset + page.items.length;
        });
      }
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

  Future<void> _open(Widget page) async {
    final result = await Navigator.of(
      context,
    ).push(MaterialPageRoute<Object?>(builder: (_) => page));
    if (!mounted) return;
    _tabs.clear();
    if (page is ScheduleEditorScreen && result is ScheduledTask) {
      await _open(
        ScheduleTaskScreen(repository: widget.repository, taskId: result.id),
      );
    } else {
      await _load();
    }
  }

  @override
  void dispose() {
    _generation++;
    _tabController.dispose();
    _scroll.dispose();
    _searchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final count = _tab == 0 ? _tasks.length : _runs.length;
    final filters = _tab == 0
        ? {
            '': AppText.current('全部'),
            'active': AppText.current('已启用'),
            'paused': AppText.current('已暂停'),
            'disabled': AppText.current('已停用'),
            'expired': AppText.current('已到期'),
          }
        : {
            '': AppText.current('全部'),
            'running': AppText.current('执行中'),
            'succeeded': AppText.current('已完成'),
            'failed': AppText.current('失败'),
            'needs_attention': AppText.current('需处理'),
            'queued': AppText.current('排队中'),
            'waiting_session': AppText.current('等待会话'),
            'cancelled': AppText.current('已取消'),
            'skipped_busy': AppText.current('已跳过'),
          };
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('定时任务')),
        actions: [
          IconButton(
            tooltip: AppText.current('刷新'),
            onPressed: _loading ? null : () => _load(),
            icon: const Icon(Icons.refresh_rounded),
          ),
          IconButton(
            tooltip: AppText.current('新建任务'),
            onPressed: () =>
                _open(ScheduleEditorScreen(repository: widget.repository)),
            icon: const Icon(Icons.add_rounded),
          ),
        ],
      ),
      body: ScheduleAutoRefresh(
        // 翻页阅读时保留列表；首屏才自动刷新，避免滚动被重置或页边界混乱。
        enabled: count <= 50 && (!_scroll.hasClients || _scroll.offset < 40),
        onRefresh: () async {
          if (!_scroll.hasClients || _scroll.offset < 40) await _load();
        },
        child: SafeArea(
          top: false,
          child: LayoutBuilder(
            builder: (context, bounds) {
              final gutter = ((bounds.maxWidth - 680) / 2).clamp(
                bounds.maxWidth <= 380 ? 16.0 : 20.0,
                double.infinity,
              );
              final tokens = context.appThemeTokens;
              return Column(
                children: [
                  Padding(
                    padding: EdgeInsets.fromLTRB(gutter, 8, gutter, 8),
                    child: TabBar(
                      controller: _tabController,
                      onTap: _switchTab,
                      labelColor: tokens.textPrimary,
                      unselectedLabelColor: tokens.textMuted,
                      labelStyle: ScheduleType.section(
                        context,
                      ).copyWith(height: 1.25),
                      unselectedLabelStyle: ScheduleType.body(
                        context,
                      ).copyWith(height: 1.25),
                      indicatorColor: tokens.primary,
                      indicatorWeight: 2.5,
                      indicatorSize: TabBarIndicatorSize.label,
                      dividerColor: Colors.transparent,
                      tabs: [
                        for (final label in [
                          AppText.current('任务'),
                          AppText.current('执行记录'),
                        ])
                          Tab(
                            height:
                                MediaQuery.textScalerOf(context).scale(1) > 1.3
                                ? 76
                                : 48,
                            child: Text(
                              label,
                              textAlign: TextAlign.center,
                              maxLines: 2,
                            ),
                          ),
                      ],
                    ),
                  ),
                  Expanded(
                    child: RefreshIndicator(
                      onRefresh: () => _load(),
                      child: ListView.builder(
                        key: ValueKey('schedule-list-$_tab'),
                        controller: _scroll,
                        physics: const AlwaysScrollableScrollPhysics(),
                        keyboardDismissBehavior:
                            ScrollViewKeyboardDismissBehavior.onDrag,
                        padding: EdgeInsets.fromLTRB(gutter, 8, gutter, 24),
                        itemCount: count + 2,
                        itemBuilder: (context, index) {
                          if (index == 0) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                if (_tab == 0)
                                  TextField(
                                    controller: _searchController,
                                    style: ScheduleType.body(context),
                                    textInputAction: TextInputAction.search,
                                    decoration: InputDecoration(
                                      hintText: AppText.current('搜索任务'),
                                      fillColor: tokens.surface,
                                      prefixIcon: const Icon(
                                        Icons.search_rounded,
                                        size: 20,
                                      ),
                                      suffixIcon: IconButton(
                                        tooltip: AppText.current('搜索'),
                                        icon: const Icon(
                                          Icons.arrow_forward_rounded,
                                          size: 20,
                                        ),
                                        onPressed: () {
                                          _search = _searchController.text
                                              .trim();
                                          FocusScope.of(context).unfocus();
                                          _reset();
                                        },
                                      ),
                                    ),
                                    onSubmitted: (value) {
                                      _search = value.trim();
                                      _reset();
                                    },
                                  ),
                                const SizedBox(height: 8),
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        _tab == 0
                                            ? scheduleLocalized(
                                                '$_total 项任务',
                                                '$_total tasks',
                                              )
                                            : scheduleLocalized(
                                                '$_total 次执行',
                                                '$_total runs',
                                              ),
                                        style: ScheduleType.meta(context),
                                      ),
                                    ),
                                    Flexible(
                                      child: Align(
                                        alignment: Alignment.centerRight,
                                        child: TextButton.icon(
                                          key: const ValueKey(
                                            'schedule-status-filter',
                                          ),
                                          style: TextButton.styleFrom(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 12,
                                              vertical: 8,
                                            ),
                                            foregroundColor: _filter.isEmpty
                                                ? tokens.textSecondary
                                                : tokens.primary,
                                            textStyle: ScheduleType.secondary(
                                              context,
                                            ),
                                          ),
                                          onPressed: () async {
                                            final tab = _tab;
                                            final selected =
                                                await chooseScheduleValue(
                                                  context,
                                                  title: AppText.current(
                                                    '筛选状态',
                                                  ),
                                                  choices: filters,
                                                  selected: _filter,
                                                );
                                            if (!mounted ||
                                                selected == null ||
                                                tab != _tab ||
                                                selected == _filter) {
                                              return;
                                            }
                                            _filter = selected;
                                            _reset();
                                          },
                                          icon: const Icon(
                                            Icons.tune_rounded,
                                            size: 18,
                                          ),
                                          label: Text(
                                            filters[_filter] ??
                                                AppText.current('全部'),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                SizedBox(
                                  height: 2,
                                  child: _loading
                                      ? const LinearProgressIndicator(
                                          minHeight: 2,
                                        )
                                      : null,
                                ),
                                if (_error != null)
                                  ScheduleHint(
                                    _error!,
                                    error: true,
                                    onRetry: () => _load(),
                                  ),
                                const SizedBox(height: 12),
                              ],
                            );
                          }
                          if (index == count + 1) {
                            return count == 0 && !_loading && _error == null
                                ? ScheduleSection(
                                    children: [
                                      ScheduleHint(
                                        _tab == 0
                                            ? (_search.isNotEmpty ||
                                                      _filter.isNotEmpty
                                                  ? AppText.current(
                                                      '没有符合条件的任务。',
                                                    )
                                                  : AppText.current(
                                                      '还没有定时任务，点击右上角创建。',
                                                    ))
                                            : AppText.current('暂无执行记录。'),
                                      ),
                                    ],
                                  )
                                : _nextOffset < _total
                                ? TextButton(
                                    onPressed: _loading
                                        ? null
                                        : () => _load(more: true),
                                    child: Text(AppText.current('加载更多')),
                                  )
                                : const SizedBox(height: 8);
                          }
                          final item = index - 1;
                          return _tab == 0
                              ? ScheduleTaskTile(
                                  task: _tasks[item],
                                  onTap: () => _open(
                                    ScheduleTaskScreen(
                                      repository: widget.repository,
                                      taskId: _tasks[item].id,
                                    ),
                                  ),
                                )
                              : ScheduleRunTile(
                                  run: _runs[item],
                                  onTap: () => _open(
                                    ScheduleRunScreen(
                                      repository: widget.repository,
                                      runId: _runs[item].id,
                                    ),
                                  ),
                                );
                        },
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

class _ScheduleTabSnapshot {
  const _ScheduleTabSnapshot(
    this.tasks,
    this.runs,
    this.filter,
    this.search,
    this.total,
    this.nextOffset,
    this.position,
  );
  final List<ScheduledTask> tasks;
  final List<ScheduledRun> runs;
  final String filter, search;
  final int total, nextOffset;
  final double position;
}
