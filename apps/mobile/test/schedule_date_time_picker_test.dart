import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/schedules/schedule_date_time_picker.dart';
import 'support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  for (final locale in ['zh', 'en']) {
    for (final time in [false, true]) {
      testWidgets('$locale ${time ? '时间' : '日期'} 大字键盘下可输入、校验和确认', (
        tester,
      ) async {
        tester.view.physicalSize = const Size(320, 640);
        tester.view.devicePixelRatio = 1;
        const safe = FakeViewPadding(top: 44, bottom: 34);
        tester.view.padding = safe;
        tester.view.viewPadding = safe;
        addTearDown(tester.view.reset);
        AppText.setLocalePreset(
          locale == 'zh' ? AppLocalePreset.zh : AppLocalePreset.en,
        );
        addTearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));
        final key = GlobalKey();
        Object? result;
        await tester.pumpWidget(
          RepaintBoundary(
            key: key,
            child: MaterialApp(
              debugShowCheckedModeBanner: false,
              theme: AppThemeFactory.professionalLight(),
              locale: Locale(locale),
              supportedLocales: const [Locale('zh'), Locale('en')],
              localizationsDelegates: GlobalMaterialLocalizations.delegates,
              builder: (context, child) => MediaQuery(
                data: MediaQuery.of(
                  context,
                ).copyWith(textScaler: TextScaler.linear(2)),
                child: child!,
              ),
              home: Scaffold(
                body: Builder(
                  builder: (context) => Center(
                    child: TextButton(
                      onPressed: () async {
                        result = time
                            ? await pickScheduleTime(
                                context,
                                initialTime: const TimeOfDay(
                                  hour: 9,
                                  minute: 0,
                                ),
                              )
                            : await pickScheduleDate(
                                context,
                                initialDate: DateTime(2026, 10, 21),
                                firstDate: DateTime(2000),
                                lastDate: DateTime(2050),
                              );
                      },
                      child: const Text('open'),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.text('open'));
        await tester.pumpAndSettle();
        tester.view.viewInsets = const FakeViewPadding(bottom: 240);
        tester.view.padding = const FakeViewPadding(top: 44);
        await tester.pumpAndSettle();
        final dialog = find.byType(Dialog);
        final fields = find.descendant(
          of: dialog,
          matching: find.byType(TextFormField),
        );
        final confirm = find.descendant(
          of: dialog,
          matching: find.byType(FilledButton),
        );
        final surface = tester.getRect(
          find.descendant(of: dialog, matching: find.byType(Material)).first,
        );
        final button = tester.getRect(confirm);
        expect(surface.left, greaterThanOrEqualTo(16));
        expect(surface.top, greaterThanOrEqualTo(44));
        expect(surface.bottom, lessThanOrEqualTo(640 - 240 - 12));
        expect(button.right, lessThanOrEqualTo(surface.right - 16));
        expect(button.bottom, lessThanOrEqualTo(surface.bottom - 16));
        expect(
          tester.getRect(fields.first).left,
          greaterThanOrEqualTo(surface.left + 20),
        );
        expect(
          tester.getRect(fields.last).right,
          lessThanOrEqualTo(surface.right - 20),
        );
        await tester.enterText(fields.first, time ? '99' : 'invalid');
        await tester.tap(confirm);
        await tester.pumpAndSettle();
        expect(dialog, findsOneWidget);
        expect(result, isNull);
        if (time) {
          await tester.enterText(fields.first, '23');
          await tester.enterText(fields.last, '05');
        } else {
          final labels = MaterialLocalizations.of(tester.element(dialog));
          await tester.enterText(
            fields.first,
            labels.formatCompactDate(DateTime(2026, 10, 23)),
          );
        }
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await captureSettingsReview(
          tester,
          key,
          '${time ? 'time' : 'date'}-keyboard-$locale-320-2x',
        );
        await tester.tap(confirm);
        await tester.pumpAndSettle();
        expect(dialog, findsNothing);
        expect(
          result,
          time ? const TimeOfDay(hour: 23, minute: 5) : DateTime(2026, 10, 23),
        );
        expect(tester.takeException(), isNull);
      });
    }
  }
}
