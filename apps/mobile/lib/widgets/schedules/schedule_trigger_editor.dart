import '../../l10n/app_text.dart';
import 'package:flutter/material.dart';
import 'schedule_ui.dart';
import 'schedule_layout.dart';
import 'schedule_picker_sheet.dart';
import 'schedule_date_time_picker.dart';
import '../../theme/app_theme_tokens.dart';

class ScheduleTriggerEditor extends StatefulWidget {
  const ScheduleTriggerEditor({
    super.key,
    required this.value,
    required this.onChanged,
  });
  final Map<String, dynamic> value;
  final ValueChanged<Map<String, dynamic>> onChanged;
  @override
  State<ScheduleTriggerEditor> createState() => _ScheduleTriggerEditorState();
}

class _ScheduleTriggerEditorState extends State<ScheduleTriggerEditor> {
  late String _kind;
  late final TextEditingController _zone;
  late final TextEditingController _cron;
  late final TextEditingController _minutes;
  late DateTime _date;
  TimeOfDay _clock = const TimeOfDay(hour: 9, minute: 0);
  Set<int> _days = {1, 2, 3, 4, 5};
  @override
  void initState() {
    super.initState();
    final value = widget.value;
    _kind = value['type']?.toString() ?? 'once';
    _zone = TextEditingController(
      text: value['timezone']?.toString() ?? 'Asia/Shanghai',
    );
    _cron = TextEditingController(
      text: value['expression']?.toString() ?? '0 9 * * *',
    );
    _minutes = TextEditingController(
      text: '${(value['intervalSeconds'] as num? ?? 3600) / 60}'.replaceFirst(
        RegExp(r'\.0$'),
        '',
      ),
    );
    _date =
        DateTime.tryParse(
          value['runAt']?.toString() ?? value['startsAt']?.toString() ?? '',
        )?.toLocal() ??
        DateTime.now().add(const Duration(hours: 1));
    if (_kind == 'cron') {
      final parts = _cron.text.split(RegExp(r'\s+'));
      if (parts.length == 5 &&
          int.tryParse(parts[0]) != null &&
          int.tryParse(parts[1]) != null &&
          parts[2] == '*' &&
          parts[3] == '*') {
        _clock = TimeOfDay(
          hour: int.parse(parts[1]),
          minute: int.parse(parts[0]),
        );
        if (parts[4] == '*') {
          _kind = 'daily';
        } else if (RegExp(r'^[0-6](,[0-6])*$').hasMatch(parts[4])) {
          _kind = 'weekly';
          _days = parts[4].split(',').map(int.parse).toSet();
        }
      }
    }
  }

  void _emit() {
    final timezone = _zone.text.trim();
    widget.onChanged(switch (_kind) {
      'once' => {
        'type': 'once',
        'runAt': _date.toUtc().toIso8601String(),
        'timezone': timezone,
      },
      'interval' => {
        'type': 'interval',
        'intervalSeconds': ((double.tryParse(_minutes.text) ?? 0) * 60).round(),
        'startsAt': _date.toUtc().toIso8601String(),
        'timezone': timezone,
      },
      'daily' => {
        'type': 'cron',
        'expression': '${_clock.minute} ${_clock.hour} * * *',
        'timezone': timezone,
      },
      'weekly' => {
        'type': 'cron',
        'expression':
            '${_clock.minute} ${_clock.hour} * * ${(_days.toList()..sort()).join(',')}',
        'timezone': timezone,
      },
      _ => {
        'type': 'cron',
        'expression': _cron.text.trim(),
        'timezone': timezone,
      },
    });
  }

  Future<void> _pickDate() async {
    final today = DateTime.now();
    final first = DateTime(2000);
    final date = await pickScheduleDate(
      context,
      initialDate: _date,
      firstDate: first,
      lastDate: DateTime(today.year + 30),
    );
    if (!mounted || date == null) return;
    final time = await pickScheduleTime(
      context,
      initialTime: TimeOfDay.fromDateTime(_date),
    );
    if (!mounted || time == null) return;
    setState(
      () => _date = DateTime(
        date.year,
        date.month,
        date.day,
        time.hour,
        time.minute,
      ),
    );
    _emit();
  }

  @override
  void dispose() {
    _zone.dispose();
    _cron.dispose();
    _minutes.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      ScheduleSelectRow(
        label: AppText.current('重复规则'),
        value: {
          'once': AppText.current('单次'),
          'daily': AppText.current('每日'),
          'weekly': AppText.current('每周'),
          'interval': AppText.current('间隔'),
          'cron': 'Cron',
        }[_kind]!,
        onTap: () async {
          final selected = await chooseScheduleValue(
            context,
            title: AppText.current('重复规则'),
            choices: {
              'once': AppText.current('单次'),
              'daily': AppText.current('每日'),
              'weekly': AppText.current('每周'),
              'interval': AppText.current('间隔'),
              'cron': 'Cron',
            },
            selected: _kind,
          );
          if (!mounted || selected == null || selected == _kind) return;
          setState(() => _kind = selected);
          _emit();
        },
      ),
      const SizedBox(height: 12),
      if (_kind == 'once' || _kind == 'interval')
        ScheduleSelectRow(
          label: AppText.current(_kind == 'once' ? '执行时间' : '起始时间'),
          value: scheduleTime(_date.toIso8601String()),
          icon: Icons.calendar_today_outlined,
          onTap: _pickDate,
        ),
      if (_kind == 'interval')
        Padding(
          padding: const EdgeInsets.only(top: 12),
          child: TextFormField(
            style: ScheduleType.body(context),
            controller: _minutes,
            decoration: InputDecoration(
              labelText: AppText.current('间隔（分钟，至少 5）'),
            ),
            keyboardType: TextInputType.number,
            validator: (v) => (double.tryParse(v ?? '') ?? 0) < 5
                ? AppText.current('间隔不能少于 5 分钟')
                : null,
            onChanged: (_) => _emit(),
          ),
        ),
      if (_kind == 'daily' || _kind == 'weekly')
        ScheduleSelectRow(
          label: AppText.current('执行时间'),
          value: _clock.format(context),
          icon: Icons.schedule_rounded,
          onTap: () async {
            final time = await pickScheduleTime(context, initialTime: _clock);
            if (!mounted || time == null) return;
            setState(() => _clock = time);
            _emit();
          },
        ),
      if (_kind == 'weekly')
        FormField<Set<int>>(
          validator: (_) => _days.isEmpty ? AppText.current('至少选择一天') : null,
          builder: (state) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              LayoutBuilder(
                builder: (context, bounds) {
                  final minimum =
                      (MediaQuery.textScalerOf(context).scale(26) + 16).clamp(
                        48.0,
                        160.0,
                      );
                  final columns = ((bounds.maxWidth + 6) / (minimum + 6))
                      .floor()
                      .clamp(1, 4);
                  final cellWidth =
                      (bounds.maxWidth - (columns - 1) * 6) / columns;
                  return Wrap(
                    spacing: 6,
                    children: [
                      for (final day in [1, 2, 3, 4, 5, 6, 0])
                        SizedBox(
                          width: cellWidth,
                          child: Semantics(
                            selected: _days.contains(day),
                            button: true,
                            child: Padding(
                              padding: const EdgeInsets.only(top: 8),
                              child: Material(
                                color: _days.contains(day)
                                    ? context.appThemeTokens.primarySoft
                                    : context.appThemeTokens.surfaceSoft,
                                borderRadius: BorderRadius.circular(12),
                                child: InkWell(
                                  borderRadius: BorderRadius.circular(12),
                                  onTap: () {
                                    setState(() {
                                      _days.contains(day)
                                          ? _days.remove(day)
                                          : _days.add(day);
                                    });
                                    state.didChange(_days);
                                    _emit();
                                  },
                                  child: ConstrainedBox(
                                    constraints: const BoxConstraints(
                                      minWidth: 48,
                                      minHeight: 48,
                                    ),
                                    child: Padding(
                                      padding: const EdgeInsets.all(8),
                                      child: Center(
                                        widthFactor: 1,
                                        heightFactor: 1,
                                        child: Text(
                                          [
                                            AppText.current('周日'),
                                            AppText.current('周一'),
                                            AppText.current('周二'),
                                            AppText.current('周三'),
                                            AppText.current('周四'),
                                            AppText.current('周五'),
                                            AppText.current('周六'),
                                          ][day],
                                          style: ScheduleType.secondary(context)
                                              .copyWith(
                                                fontWeight: _days.contains(day)
                                                    ? FontWeight.w600
                                                    : FontWeight.w400,
                                                color: _days.contains(day)
                                                    ? context
                                                          .appThemeTokens
                                                          .primary
                                                    : context
                                                          .appThemeTokens
                                                          .textSecondary,
                                              ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  );
                },
              ),
              if (state.hasError) ScheduleHint(state.errorText!, error: true),
            ],
          ),
        ),
      if (_kind == 'cron')
        TextFormField(
          style: ScheduleType.body(context),
          controller: _cron,
          decoration: InputDecoration(
            labelText: AppText.current('Cron 表达式'),
            hintText: '0 9 * * *',
          ),
          validator: (v) => v?.trim().isEmpty != false
              ? AppText.current('请输入 Cron 规则')
              : null,
          onChanged: (_) => _emit(),
        ),
      const SizedBox(height: 12),
      TextFormField(
        style: ScheduleType.body(context),
        controller: _zone,
        decoration: InputDecoration(
          labelText: AppText.current('规则时区'),
          hintText: AppText.current('Asia/Shanghai'),
        ),
        validator: (v) =>
            v?.trim().isEmpty != false ? AppText.current('请输入时区') : null,
        onChanged: (_) => _emit(),
      ),
      ScheduleHint(
        _kind == 'once' || _kind == 'interval'
            ? scheduleLocalized(
                '日期选择使用手机本地时间（${DateTime.now().timeZoneName}）。',
                'Date selection uses your phone’s time zone (${DateTime.now().timeZoneName}).',
              )
            : AppText.current('执行时间按上方规则时区计算；保存后可查看下一次执行时间。'),
      ),
    ],
  );
}
