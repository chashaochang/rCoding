import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/l10n/harmony_install_translations.dart';
import 'package:remote_vibecoding_mobile/widgets/harmony_self_update_dialog.dart';

void main() {
  test('鸿蒙安装文案完整翻译并保留动态占位符', () {
    final placeholders = RegExp(r'\{\w+\}');
    for (final entry in harmonyInstallEnglish.entries) {
      expect(AppText.translate(entry.key, const Locale('zh')), entry.key);
      final translated = AppText.translate(entry.key, const Locale('en'));
      expect(translated, entry.value, reason: entry.key);
      expect(translated, isNot(matches(RegExp(r'[\u3400-\u9fff]'))));
      expect(
        placeholders.allMatches(translated).map((match) => match[0]).toSet(),
        placeholders.allMatches(entry.key).map((match) => match[0]).toSet(),
        reason: entry.key,
      );
    }
  });

  for (final locale in [AppLocalePreset.zh, AppLocalePreset.en]) {
    testWidgets('自身更新提示在短屏大字下可操作：${locale.name}', (tester) async {
      AppText.setLocalePreset(locale);
      addTearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
      tester.view.physicalSize = const Size(320, 480);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      bool? result;
      await tester.pumpWidget(
        MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(2)),
            child: child!,
          ),
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () async {
                  result = await showDialog<bool>(
                    context: context,
                    barrierDismissible: false,
                    builder: (_) => const HarmonySelfUpdateDialog(),
                  );
                },
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.text(AppText.current('即将更新 rCodex')), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.tap(find.text(AppText.current('暂不安装')));
      await tester.pumpAndSettle();
      expect(result, isFalse);
    });
  }
}
