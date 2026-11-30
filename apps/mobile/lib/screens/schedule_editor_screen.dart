import '../l10n/app_text.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import '../models/schedule_configuration.dart';
import '../models/scheduled_task.dart';
import '../services/schedule_repository.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../widgets/app_floating_bottom_bar.dart';
import '../widgets/schedules/schedule_layout.dart';
import '../widgets/schedules/schedule_picker_sheet.dart';
import '../widgets/schedules/schedule_runtime_editor.dart';
import '../widgets/schedules/schedule_trigger_editor.dart';
import '../widgets/schedules/schedule_ui.dart';
import '../widgets/schedules/schedule_session_picker.dart';

class ScheduleEditorScreen extends StatefulWidget {
  const ScheduleEditorScreen({super.key, required this.repository, this.task});
  final ScheduleRepository repository;
  final ScheduledTask? task;
  @override
  State<ScheduleEditorScreen> createState() => _ScheduleEditorScreenState();
}

class _ScheduleEditorScreenState extends State<ScheduleEditorScreen> {
  final _form = GlobalKey<FormState>();
  late Map<String, dynamic> _input;
  late final String _original;
  ScheduleConfigurationOptionsModel? _options;
  bool _saving = false;
  bool _loading = true;
  bool _allowPop = false;
  bool _paused = false;
  String? _error;
  bool _askingDiscard = false;
  @override
  void initState() {
    super.initState();
    _input =
        widget.task?.editableInput() ??
        {
          'name': '',
          'description': '',
          'prompt': '',
          'executionMode': 'assistant',
          'deliveryMode': 'isolated',
          'trigger': {
            'type': 'once',
            'runAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toUtc()
                .toIso8601String(),
            'timezone': 'Asia/Shanghai',
          },
          'notificationMode': 'none',
          'notificationChannelIds': <String>[],
          'notifyOnFailure': true,
          'maxRuntimeSeconds': 900,
          'maxHeartbeatWaitSeconds': 600,
          'maxConsecutiveFailures': 3,
          'notificationSummaryMaxChars': 800,
        };
    _original = jsonEncode(_input);
    _loadOptions();
  }

  bool get _dirty => jsonEncode(_input) != _original || _paused;
  Future<void> _loadOptions() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final options = await widget.repository.options();
      if (mounted) setState(() => _options = options);
    } catch (error) {
      if (mounted) setState(() => _error = scheduleError(error));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _changeMode(String mode) {
    setState(() {
      _input['executionMode'] = mode;
      for (final key in [
        'workspacePath',
        'targetSessionId',
        'skillName',
        'permissionMode',
        'deliveryMode',
      ]) {
        _input.remove(key);
      }
      if (mode == 'development') _input['permissionMode'] = 'auto';
      if (mode == 'assistant') _input['deliveryMode'] = 'isolated';
      if (mode == 'heartbeat') {
        for (final key in [
          'providerConfigId',
          'model',
          'reasoningEffort',
          'serviceTier',
        ]) {
          _input.remove(key);
        }
      }
    });
  }

  Future<void> _save() async {
    if (_saving ||
        _loading ||
        _options == null ||
        !_form.currentState!.validate()) {
      return;
    }
    final mode = _input['executionMode'];
    if (mode != 'heartbeat' &&
        ((_input['providerConfigId'] as String? ?? '').isEmpty ||
            (_input['model'] as String? ?? '').isEmpty)) {
      setState(() => _error = AppText.current('请选择 Provider 和模型。'));
      return;
    }
    final channels = List<String>.from(
      _input['notificationChannelIds'] as List? ?? [],
    );
    if (channels.any(
      (id) => !_options!.channels.any((c) => c.id == id && c.ready),
    )) {
      setState(() => _error = AppText.current('部分通知渠道暂不可用，请重新选择。'));
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final task = await widget.repository.save(
        _input,
        existing: widget.task,
        paused: _paused,
      );
      if (!mounted) return;
      setState(() {
        _allowPop = true;
        _saving = false;
      });
      Navigator.pop(context, task);
    } catch (error) {
      if (mounted) {
        setState(() {
          _error = scheduleError(error, writing: true);
          _saving = false;
        });
      }
    }
  }

  Future<void> _discard() async {
    if (_saving || _askingDiscard) return;
    _askingDiscard = true;
    final discard = await confirmSchedule(
      context,
      AppText.current('放弃未保存的修改？'),
      AppText.current('返回后本次输入不会保存。'),
    );
    _askingDiscard = false;
    if (!mounted || !discard) return;
    setState(() => _allowPop = true);
    Navigator.pop(context);
  }

  Widget _field(
    String key,
    String label, {
    int lines = 1,
    int? maxLength,
    bool required = false,
    bool number = false,
    int? min,
    int? max,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(label, style: ScheduleType.secondary(context)),
        const SizedBox(height: 8),
        Semantics(
          label: label,
          child: TextFormField(
            style: ScheduleType.body(context),
            key: ValueKey('schedule-field-$key-${_input['executionMode']}'),
            initialValue: _input[key]?.toString() ?? '',
            decoration: const InputDecoration(),
            buildCounter:
                (_, {required currentLength, required isFocused, maxLength}) =>
                    isFocused && maxLength != null
                    ? Text(
                        '$currentLength/$maxLength',
                        style: ScheduleType.meta(context),
                      )
                    : null,
            minLines: lines,
            maxLines: lines == 1 ? 1 : lines + 3,
            maxLength: maxLength,
            keyboardType: number
                ? TextInputType.number
                : lines > 1
                ? TextInputType.multiline
                : TextInputType.text,
            validator: (value) {
              if (required && (value?.trim().isEmpty ?? true)) {
                return scheduleLocalized('请填写$label', 'Please enter $label.');
              }
              if (number) {
                final n = int.tryParse(value ?? '');
                if (n == null || n < min! || n > max!) {
                  return scheduleLocalized(
                    '请输入 $min–$max 的整数',
                    'Enter a whole number from $min to $max.',
                  );
                }
              }
              return null;
            },
            onChanged: (value) => setState(() {
              if (number) {
                _input[key] = int.tryParse(value);
              } else if (value.isEmpty && !required) {
                _input.remove(key);
              } else {
                _input[key] = value;
              }
            }),
          ),
        ),
      ],
    ),
  );
  @override
  Widget build(BuildContext context) {
    final options = _options;
    final mode = _input['executionMode'];
    final channels = List<String>.from(
      _input['notificationChannelIds'] as List? ?? [],
    );
    final modes = {
      'assistant': AppText.current('助手任务'),
      'development': AppText.current('开发任务'),
      'heartbeat': AppText.current('会话巡检'),
    };
    final canSave = !_saving && !_loading && options != null;
    return PopScope(
      canPop: _allowPop || (!_dirty && !_saving),
      onPopInvokedWithResult: (popped, result) {
        if (!popped) _discard();
      },
      child: SettingsScaffold(
        appBar: AppFloatingAppBar(
          title: Text(
            widget.task == null
                ? AppText.current('新建定时任务')
                : AppText.current('编辑任务'),
          ),
        ),
        bottomNavigationBar: AppFloatingBottomBar(
          child: Tooltip(
            message: AppText.current('保存任务'),
            child: FilledButton(
              onPressed: canSave ? _save : null,
              child: Text(
                _saving ? AppText.current('保存中…') : AppText.current('保存任务'),
              ),
            ),
          ),
        ),
        body: AbsorbPointer(
          absorbing: _saving,
          child: Form(
            key: _form,
            child: SettingsPageBody(
              children: [
                if (_loading) const LinearProgressIndicator(minHeight: 2),
                if (_error != null)
                  ScheduleHint(
                    _error!,
                    error: true,
                    onRetry: options == null ? _loadOptions : null,
                  ),
                ScheduleSection(
                  title: AppText.current('做什么'),
                  children: [
                    _field(
                      'name',
                      AppText.current('任务名称'),
                      required: true,
                      maxLength: 120,
                    ),
                    _field(
                      'prompt',
                      AppText.current('任务内容'),
                      required: true,
                      lines: 4,
                      maxLength: 20000,
                    ),
                  ],
                ),
                ScheduleSection(
                  title: AppText.current('什么时候'),
                  children: [
                    ScheduleTriggerEditor(
                      value: scheduleMap(_input['trigger']),
                      onChanged: (value) =>
                          setState(() => _input['trigger'] = value),
                    ),
                  ],
                ),
                ScheduleSection(
                  title: AppText.current('如何执行'),
                  children: [
                    ScheduleSelectRow(
                      label: AppText.current('执行方式'),
                      value: modes[mode] ?? AppText.current('助手任务'),
                      onTap: widget.task != null
                          ? null
                          : () async {
                              final selected = await chooseScheduleValue(
                                context,
                                title: AppText.current('执行方式'),
                                choices: modes,
                                selected: mode.toString(),
                              );
                              if (mounted &&
                                  selected != null &&
                                  selected != mode) {
                                _changeMode(selected);
                              }
                            },
                    ),
                    const SizedBox(height: 16),
                    if (mode == 'development') ...[
                      _field(
                        'workspacePath',
                        AppText.current('Gateway 工作目录'),
                        required: true,
                        maxLength: 4096,
                      ),
                      _field(
                        'skillName',
                        AppText.current('Skill 名称（可选）'),
                        maxLength: 200,
                      ),
                      ScheduleHint(AppText.current('在独立执行会话中运行，权限为自动审批。')),
                    ],
                    if (mode == 'heartbeat')
                      ScheduleSessionPicker(
                        repository: widget.repository,
                        sessionId: _input['targetSessionId'] as String?,
                        onSelected: (session) => setState(() {
                          _input['targetSessionId'] = session.id;
                          _input['providerConfigId'] = session.providerConfigId;
                          _input['model'] = session.modelLabel;
                        }),
                      ),
                    if (options != null)
                      ScheduleRuntimeEditor(
                        input: _input,
                        options: options,
                        onChanged: (input) => setState(() => _input = input),
                      ),
                  ],
                ),
                ScheduleSection(
                  title: AppText.current('通知'),
                  children: [
                    ScheduleSelectRow(
                      icon: Icons.notifications_outlined,
                      label: AppText.current('通知渠道'),
                      value: channels.isEmpty
                          ? AppText.current('仅保留执行记录')
                          : channels
                                .map(
                                  (id) =>
                                      options?.channels
                                          .where((c) => c.id == id)
                                          .firstOrNull
                                          ?.name ??
                                      AppText.current('不可用渠道'),
                                )
                                .join('、'),
                      onTap: options == null
                          ? null
                          : () async {
                              final selected = await selectScheduleChannels(
                                context,
                                options,
                                channels.toSet(),
                              );
                              if (!mounted || selected == null) return;
                              setState(() {
                                _input['notificationChannelIds'] = selected
                                    .toList();
                                _input['notificationMode'] = selected.isEmpty
                                    ? 'none'
                                    : 'channels';
                              });
                            },
                    ),
                    if (channels.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          AppText.current('失败时通知'),
                          style: ScheduleType.body(context),
                        ),
                        value: _input['notifyOnFailure'] != false,
                        onChanged: (value) =>
                            setState(() => _input['notifyOnFailure'] = value),
                      ),
                    ],
                  ],
                ),
                ScheduleDisclosure(
                  title: AppText.current('高级设置'),
                  children: [
                    _field(
                      'description',
                      AppText.current('备注'),
                      maxLength: 500,
                    ),
                    _field(
                      'maxRuntimeSeconds',
                      AppText.current('最长执行时间（秒）'),
                      number: true,
                      min: 60,
                      max: 3600,
                    ),
                    _field(
                      'maxConsecutiveFailures',
                      AppText.current('连续失败停用次数'),
                      number: true,
                      min: 1,
                      max: 10,
                    ),
                    if (mode == 'heartbeat')
                      _field(
                        'maxHeartbeatWaitSeconds',
                        AppText.current('等待会话空闲（秒）'),
                        number: true,
                        min: 30,
                        max: 3600,
                      ),
                    _field(
                      'notificationSummaryMaxChars',
                      AppText.current('通知摘要字数'),
                      number: true,
                      min: 100,
                      max: 2000,
                    ),
                    _field(
                      'expiresAt',
                      AppText.current('截止时间（可选，含时区的 ISO 时间）'),
                    ),
                    if (widget.task == null)
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          AppText.current('创建后先暂停'),
                          style: ScheduleType.body(context),
                        ),
                        value: _paused,
                        onChanged: (value) => setState(() => _paused = value),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
