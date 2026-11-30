import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/schedule_draft.dart';
import 'schedule_configuration_sheet.dart';
import '../../services/gateway_api.dart';
import '../../services/schedule_repository.dart';
import '../../screens/schedule_task_screen.dart';
import '../../theme/app_theme_tokens.dart';
import '../../theme/app_settings_style.dart';
import '../app_modal_bottom_sheet.dart';

enum ScheduleDraftAction { confirm, cancel }

typedef ScheduleDraftResolver =
    Future<ScheduleDraftModel> Function(
      ScheduleDraftModel draft,
      ScheduleDraftAction action,
    );

typedef ScheduleRunSessionResolver = Future<String?> Function(String runId);

class ScheduleDraftCard extends StatefulWidget {
  const ScheduleDraftCard({
    super.key,
    required this.draft,
    this.gatewayConfig,
    this.namespaceId,
    this.onOpenSession,
    this.resolveDraft,
    this.resolveRunSession,
    this.loadConfiguration,
    this.saveConfiguration,
    this.gatewayApi = const GatewayApi(),
  });

  final ScheduleDraftModel draft;
  final AuthConfig? gatewayConfig;
  final String? namespaceId;
  final ValueChanged<String>? onOpenSession;
  final ScheduleDraftResolver? resolveDraft;
  final ScheduleRunSessionResolver? resolveRunSession;
  final GatewayApi gatewayApi;
  final ScheduleConfigurationLoader? loadConfiguration;
  final ScheduleConfigurationSaver? saveConfiguration;

  @override
  State<ScheduleDraftCard> createState() => _ScheduleDraftCardState();
}

class _ScheduleDraftCardState extends State<ScheduleDraftCard> {
  late ScheduleDraftModel _draft = widget.draft;
  bool _submitting = false;
  bool _openingSession = false;
  String _error = '';
  bool _editing = false;
  String _notice = '';

  @override
  void didUpdateWidget(covariant ScheduleDraftCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.draft.status != widget.draft.status ||
        oldWidget.draft.scheduleId != widget.draft.scheduleId ||
        oldWidget.draft.runId != widget.draft.runId ||
        oldWidget.draft.confirmationToken != widget.draft.confirmationToken) {
      _draft = widget.draft;
      _error = '';
    }
  }

  Future<ScheduleDraftModel> _resolve(ScheduleDraftAction action) {
    final custom = widget.resolveDraft;
    if (custom != null) {
      return custom(_draft, action);
    }
    final config = widget.gatewayConfig;
    if (config == null) {
      throw Exception(AppText.current('任务确认信息暂不可用，请刷新会话后重试。'));
    }
    return widget.gatewayApi.resolveScheduleDraft(
      config,
      draft: _draft,
      confirm: action == ScheduleDraftAction.confirm,
    );
  }

  Future<void> _submit(ScheduleDraftAction action) async {
    if (_submitting || _editing || !_draft.canResolve) {
      return;
    }
    setState(() {
      _submitting = true;
      _error = '';
    });
    try {
      final updated = await _resolve(action);
      if (!mounted) return;
      setState(() {
        _draft = updated;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = _friendlyError(error);
        if (_error.contains('已过期')) {
          _draft = _draft.copyWith(
            status: 'expired',
            clearConfirmationToken: true,
          );
        } else if (_error.contains('已被修改')) {
          _draft = _draft.copyWith(
            status: 'conflict',
            clearConfirmationToken: true,
          );
        }
      });
    } finally {
      if (mounted) {
        setState(() {
          _submitting = false;
        });
      }
    }
  }

  Future<void> _editConfiguration() async {
    if (_editing || _submitting) return;
    final config = widget.gatewayConfig;
    if (config == null &&
        (widget.loadConfiguration == null ||
            widget.saveConfiguration == null)) {
      return;
    }
    setState(() {
      _editing = true;
      _error = '';
      _notice = '';
    });
    try {
      final original = _draft;
      final updated = await showAppModalBottomSheet<ScheduleDraftModel>(
        context: context,
        isScrollControlled: true,
        isDismissible: false,
        enableDrag: false,
        builder: (_) => ScheduleConfigurationSheet(
          load:
              widget.loadConfiguration ??
              () => widget.gatewayApi.fetchScheduleConfiguration(
                config!,
                original,
              ),
          save:
              widget.saveConfiguration ??
              (settings, version) =>
                  widget.gatewayApi.saveScheduleConfiguration(
                    config!,
                    draft: original,
                    settings: settings,
                    expectedVersion: version,
                  ),
        ),
      );
      if (!mounted || updated == null) return;
      setState(() {
        if (updated.id == _draft.id &&
            _draft.isPending &&
            updated.configurationRevision >= _draft.configurationRevision) {
          _draft = updated;
        } else if (updated.id != original.id) {
          // 新草稿由会话事件展示，旧确认卡保留历史，避免同一草稿出现两张卡。
          _notice = context.tr('修改草稿已生成，请在会话中确认。');
        }
      });
    } finally {
      if (mounted) {
        setState(() {
          _editing = false;
        });
      }
    }
  }

  Future<void> _openExecutionSession() async {
    final runId = _draft.runId?.trim() ?? '';
    if (_openingSession || runId.isEmpty || widget.onOpenSession == null) {
      return;
    }
    setState(() {
      _openingSession = true;
      _error = '';
    });
    try {
      final custom = widget.resolveRunSession;
      final config = widget.gatewayConfig;
      final sessionId = custom != null
          ? await custom(runId)
          : config == null
          ? null
          : await widget.gatewayApi.fetchScheduleRunSessionId(config, runId);
      if (!mounted) return;
      if (sessionId == null || sessionId.trim().isEmpty) {
        setState(() {
          _error = AppText.current('执行会话正在创建，请稍后再试。');
        });
        return;
      }
      widget.onOpenSession!(sessionId);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = _friendlyError(error);
      });
    } finally {
      if (mounted) {
        setState(() {
          _openingSession = false;
        });
      }
    }
  }

  String _friendlyError(Object error) {
    final message = error.toString().replaceFirst('Exception: ', '').trim();
    if (message.contains('schedule_draft_expired')) {
      return AppText.current('草稿已过期，请让助手重新生成。');
    }
    if (message.contains('schedule_version_conflict')) {
      return AppText.current('任务已被修改，请重新生成操作草稿。');
    }
    if (message.contains('schedule_draft_not_pending')) {
      return AppText.current('草稿状态已变化，请刷新后查看。');
    }
    return message.isEmpty ? AppText.current('操作失败，请稍后重试。') : message;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final input = _draft.input;
    final status = _statusPresentation(context, _draft.status, tokens);
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: tokens.surface,
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                Icons.calendar_month_outlined,
                size: 19,
                color: tokens.primary,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _operationLabel(context, _draft.operation),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      input?.name.isNotEmpty == true
                          ? input!.name
                          : _draft.scheduleId ?? context.tr('定时任务'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        color: tokens.textPrimary,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              _StatusChip(label: status.$1, color: status.$2),
            ],
          ),
          if (input?.description.isNotEmpty == true) ...[
            const SizedBox(height: 8),
            Text(
              input!.description,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
            ),
          ],
          const SizedBox(height: 10),
          if (input != null)
            Wrap(
              spacing: 16,
              runSpacing: 8,
              children: [
                _DraftField(
                  label: context.tr('模式'),
                  value: _modeLabel(context, input.executionMode),
                ),
                _DraftField(
                  label: context.tr('计划'),
                  value: _triggerLabel(context, input),
                ),
                _DraftField(label: context.tr('时区'), value: input.timezone),
                _DraftField(
                  label: context.tr('Provider'),
                  value: input.providerDisplayName ?? context.tr('待选择'),
                ),
                _DraftField(
                  label: context.tr('模型'),
                  value: input.model ?? context.tr('待选择'),
                ),
                if ((input.workspacePath ?? '').isNotEmpty)
                  _DraftField(
                    label: context.tr('工作区'),
                    value: input.workspacePath!,
                  ),
                if ((input.targetSessionId ?? '').isNotEmpty)
                  _DraftField(
                    label: context.tr('目标会话'),
                    value: input.targetSessionId!,
                  ),
                if ((input.skillName ?? '').isNotEmpty)
                  _DraftField(label: 'Skill', value: input.skillName!),
                if ((input.permissionMode ?? '').isNotEmpty)
                  _DraftField(
                    label: context.tr('权限'),
                    value: input.permissionMode == 'auto'
                        ? context.tr('自动审查')
                        : input.permissionMode!,
                  ),
                _DraftField(
                  label: context.tr('通知'),
                  value: input.notificationChannelIds.isEmpty
                      ? context.tr('仅在会话中显示')
                      : input.notificationChannelNames.isEmpty
                      ? AppText.notificationChannelCount(
                          input.notificationChannelIds.length,
                        )
                      : input.notificationChannelIds
                            .map(
                              (id) =>
                                  input.notificationChannelNames[id] ??
                                  context.tr('待确认渠道'),
                            )
                            .join('、'),
                ),
              ],
            ),
          if (input?.prompt.isNotEmpty == true) ...[
            const SizedBox(height: 10),
            const SizedBox(height: 8),
            const SizedBox(height: 9),
            Text(
              context.tr('任务内容'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.textMuted,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              _compact(input!.prompt),
              maxLines: 4,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
                height: 1.45,
              ),
            ),
          ],
          if (_draft.isPending && !_draft.canResolve) ...[
            const SizedBox(height: 8),
            Text(
              context.tr('请刷新会话后再操作。'),
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: tokens.warning),
            ),
          ],
          if (_error.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(
              _error,
              key: const ValueKey('schedule-draft-error'),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.danger,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
          if (_notice.isNotEmpty) ...[const SizedBox(height: 8), Text(_notice)],
          if (_draft.status == 'confirmed' &&
              _draft.scheduleId != null &&
              _draft.operation != 'delete' &&
              widget.gatewayConfig != null &&
              widget.namespaceId != null)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton.icon(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => ScheduleTaskScreen(
                      repository: ScheduleRepository(
                        config: widget.gatewayConfig!,
                        namespaceId: widget.namespaceId!,
                        api: widget.gatewayApi,
                      ),
                      taskId: _draft.scheduleId!,
                    ),
                  ),
                ),
                icon: const Icon(Icons.schedule_rounded, size: 18),
                label: Text(context.tr('查看任务')),
              ),
            ),
          if (((_draft.canResolve &&
                      const ['create', 'update'].contains(_draft.operation)) ||
                  (_draft.status == 'confirmed' &&
                      _draft.scheduleId != null &&
                      _draft.operation != 'delete')) &&
              (widget.gatewayConfig != null ||
                  (widget.loadConfiguration != null &&
                      widget.saveConfiguration != null))) ...[
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton.icon(
                onPressed: _editing || _submitting ? null : _editConfiguration,
                icon: const Icon(Icons.tune_rounded, size: 18),
                label: Text(context.tr('修改配置')),
              ),
            ),
          ],
          if (_draft.canResolve) ...[
            const SizedBox(height: 10),
            Wrap(
              alignment: WrapAlignment.end,
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton(
                  onPressed: _submitting || _editing
                      ? null
                      : () => _submit(ScheduleDraftAction.cancel),
                  child: Text(context.tr('取消')),
                ),
                const SizedBox(width: 8),
                FilledButton(
                  onPressed: _submitting || _editing
                      ? null
                      : () => _submit(ScheduleDraftAction.confirm),
                  child: _submitting
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : Text(context.tr('确认')),
                ),
              ],
            ),
          ] else if ((_draft.runId ?? '').isNotEmpty &&
              widget.onOpenSession != null) ...[
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton.icon(
                onPressed: _openingSession ? null : _openExecutionSession,
                icon: _openingSession
                    ? const SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.open_in_new_rounded, size: 17),
                label: Text(context.tr('查看执行会话')),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _DraftField extends StatelessWidget {
  const _DraftField({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ConstrainedBox(
      constraints: const BoxConstraints(minWidth: 96, maxWidth: 220),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tokens.textMuted,
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 1),
          Text(
            value,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textSecondary,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.09),
        border: Border.all(color: color.withValues(alpha: 0.28)),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: color,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

(String, Color) _statusPresentation(
  BuildContext context,
  String status,
  AppThemeTokens tokens,
) {
  return switch (status) {
    'pending' => (context.tr('待确认'), tokens.warning),
    'confirmed' => (context.tr('已确认'), tokens.success),
    'cancelled' => (context.tr('已取消'), tokens.neutral),
    'expired' => (context.tr('已过期'), tokens.danger),
    'conflict' => (context.tr('已失效'), tokens.danger),
    _ => (status, tokens.neutral),
  };
}

String _operationLabel(BuildContext context, String operation) {
  return switch (operation) {
    'create' => context.tr('新建定时任务'),
    'update' => context.tr('修改定时任务'),
    'pause' => context.tr('暂停定时任务'),
    'resume' => context.tr('恢复定时任务'),
    'delete' => context.tr('删除定时任务'),
    'run_once' => context.tr('立即执行任务'),
    _ => context.tr('定时任务变更'),
  };
}

String _modeLabel(BuildContext context, String mode) {
  return switch (mode) {
    'development' => context.tr('研发任务'),
    'heartbeat' => 'Heartbeat',
    _ => context.tr('日常助手'),
  };
}

String _triggerLabel(BuildContext context, ScheduleDraftInputModel input) {
  if (input.triggerType == 'once') {
    final parsed = DateTime.tryParse(input.runAt ?? '')?.toLocal();
    return parsed == null
        ? context.tr('单次执行')
        : '${context.tr('单次')} ${parsed.month.toString().padLeft(2, '0')}/${parsed.day.toString().padLeft(2, '0')} ${parsed.hour.toString().padLeft(2, '0')}:${parsed.minute.toString().padLeft(2, '0')}';
  }
  if (input.triggerType == 'interval') {
    final minutes = ((input.intervalSeconds ?? 0) / 60).round();
    if (minutes <= 0) return context.tr('固定间隔');
    if (minutes % 1440 == 0) {
      return AppText.scheduleIntervalDays(minutes ~/ 1440);
    }
    if (minutes % 60 == 0) {
      return AppText.scheduleIntervalHours(minutes ~/ 60);
    }
    return AppText.scheduleIntervalMinutes(minutes);
  }
  return input.triggerExpression ?? 'Cron';
}

String _compact(String value, {int maxLength = 220}) {
  final normalized = value.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return '${normalized.substring(0, maxLength - 3)}...';
}
