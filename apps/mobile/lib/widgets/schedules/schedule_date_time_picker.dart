import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../l10n/app_text.dart';
import '../../theme/app_modal_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_dialog.dart';
import 'schedule_layout.dart';

// 日期网格和时钟刻度固定分列；大字或短屏改用输入，保留字号且避免数字裁切。
bool _preferInput(BuildContext context) {
  final media = MediaQuery.of(context);
  return media.textScaler.scale(14) > 14 * 1.3 ||
      media.size.height - media.viewPadding.vertical - media.viewInsets.bottom <
          600;
}

Widget _pickerTheme(BuildContext context, Widget? child) {
  final tokens = context.appThemeTokens;
  final theme = AppModalStyle.contentTheme(Theme.of(context), tokens);
  final confirm = theme.textButtonTheme.style?.copyWith(
    foregroundColor: WidgetStatePropertyAll(tokens.onDarkAction),
    backgroundColor: WidgetStatePropertyAll(tokens.primary),
  );
  final selectedSurface = WidgetStateColor.resolveWith(
    (states) => states.contains(WidgetState.selected)
        ? tokens.primarySoft
        : tokens.surfaceSoft,
  );
  final selectedText = WidgetStateColor.resolveWith(
    (states) => states.contains(WidgetState.selected)
        ? tokens.primary
        : tokens.textPrimary,
  );
  return Theme(
    data: theme.copyWith(
      datePickerTheme: theme.datePickerTheme.copyWith(
        backgroundColor: tokens.surface,
        surfaceTintColor: Colors.transparent,
        shape: AppModalStyle.shape(tokens),
        headerBackgroundColor: tokens.surface,
        headerForegroundColor: tokens.textPrimary,
        headerHeadlineStyle: ScheduleType.title(context),
        headerHelpStyle: ScheduleType.secondary(context),
        dayStyle: ScheduleType.body(context),
        weekdayStyle: ScheduleType.meta(context),
        cancelButtonStyle: theme.textButtonTheme.style,
        confirmButtonStyle: confirm,
      ),
      timePickerTheme: theme.timePickerTheme.copyWith(
        backgroundColor: tokens.surface,
        shape: AppModalStyle.shape(tokens),
        helpTextStyle: ScheduleType.section(context),
        dialBackgroundColor: tokens.surfaceSoft,
        dialHandColor: tokens.primary,
        dialTextStyle: ScheduleType.item(context),
        hourMinuteColor: selectedSurface,
        hourMinuteTextColor: selectedText,
        hourMinuteTextStyle: ScheduleType.title(context).copyWith(fontSize: 28),
        dayPeriodColor: selectedSurface,
        dayPeriodTextColor: selectedText,
        dayPeriodTextStyle: ScheduleType.secondary(context),
        cancelButtonStyle: theme.textButtonTheme.style,
        confirmButtonStyle: confirm,
      ),
    ),
    child: child!,
  );
}

Future<DateTime?> pickScheduleDate(
  BuildContext context, {
  required DateTime initialDate,
  required DateTime firstDate,
  required DateTime lastDate,
}) {
  if (_preferInput(context)) {
    final form = GlobalKey<FormState>();
    var date = initialDate;
    return showDialog<DateTime>(
      context: context,
      builder: (context) {
        final labels = MaterialLocalizations.of(context);
        return AppDialog(
          preserveContentInsets: true,
          title: Text(labels.datePickerHelpText),
          content: Form(
            key: form,
            autovalidateMode: AutovalidateMode.onUserInteraction,
            child: InputDatePickerFormField(
              initialDate: initialDate,
              firstDate: firstDate,
              lastDate: lastDate,
              autofocus: true,
              onDateSaved: (value) => date = value,
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(labels.cancelButtonLabel),
            ),
            FilledButton(
              onPressed: () {
                if (!form.currentState!.validate()) return;
                form.currentState!.save();
                Navigator.pop(context, date);
              },
              child: Text(labels.okButtonLabel),
            ),
          ],
        );
      },
    );
  }
  return showDatePicker(
    context: context,
    initialDate: initialDate,
    firstDate: firstDate,
    lastDate: lastDate,
    builder: _pickerTheme,
  );
}

Future<TimeOfDay?> pickScheduleTime(
  BuildContext context, {
  required TimeOfDay initialTime,
}) {
  if (_preferInput(context)) {
    final form = GlobalKey<FormState>();
    var hour = initialTime.hour;
    var minute = initialTime.minute;
    return showDialog<TimeOfDay>(
      context: context,
      builder: (context) {
        final labels = MaterialLocalizations.of(context);
        Widget number(
          String label,
          int initial,
          int max,
          ValueChanged<int> save, {
          bool autofocus = false,
        }) => TextFormField(
          initialValue: initial.toString().padLeft(2, '0'),
          style: ScheduleType.body(context),
          autofocus: autofocus,
          keyboardType: TextInputType.number,
          textInputAction: autofocus
              ? TextInputAction.next
              : TextInputAction.done,
          inputFormatters: [
            FilteringTextInputFormatter.digitsOnly,
            LengthLimitingTextInputFormatter(2),
          ],
          decoration: InputDecoration(labelText: label),
          validator: (value) {
            final parsed = int.tryParse(value ?? '');
            return parsed == null || parsed > max ? '0–$max' : null;
          },
          onSaved: (value) => save(int.parse(value!)),
        );
        return AppDialog(
          preserveContentInsets: true,
          title: Text(labels.timePickerInputHelpText),
          content: Form(
            key: form,
            autovalidateMode: AutovalidateMode.onUserInteraction,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  AppText.current('24 小时制'),
                  style: ScheduleType.secondary(context),
                ),
                const SizedBox(height: 16),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: number(
                        labels.timePickerHourLabel,
                        hour,
                        23,
                        (value) => hour = value,
                        autofocus: true,
                      ),
                    ),
                    const SizedBox(width: 16),
                    Expanded(
                      child: number(
                        labels.timePickerMinuteLabel,
                        minute,
                        59,
                        (value) => minute = value,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(labels.cancelButtonLabel),
            ),
            FilledButton(
              onPressed: () {
                if (!form.currentState!.validate()) return;
                form.currentState!.save();
                Navigator.pop(context, TimeOfDay(hour: hour, minute: minute));
              },
              child: Text(labels.okButtonLabel),
            ),
          ],
        );
      },
    );
  }
  return showTimePicker(
    context: context,
    initialTime: initialTime,
    builder: _pickerTheme,
  );
}
