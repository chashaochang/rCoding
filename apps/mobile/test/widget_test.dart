// This is a basic Flutter widget test.
//
// To perform an interaction with a widget in your test, use the WidgetTester
// utility in the flutter_test package. For example, you can send tap and scroll
// gestures. You can also use WidgetTester to find child widgets in the widget
// tree, read text, and verify that the values of widget properties are correct.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:remote_vibecoding_mobile/app.dart';
import 'package:remote_vibecoding_mobile/services/app_appearance_settings_service.dart';

void main() {
  testWidgets('app shell renders', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({'app_locale_preset': 'zh'});
    await tester.pumpWidget(const RemoteVibeCodingApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('连接网关'), findsOneWidget);
    expect(
      tester.widget<MaterialApp>(find.byType(MaterialApp)).themeMode,
      ThemeMode.system,
    );
  });

  testWidgets('Paseo 浅色在深色系统下仍为浅色且切换后可恢复', (tester) async {
    SharedPreferences.setMockInitialValues({
      'app_locale_preset': 'zh',
      'app_theme_preset': 'paseoLight',
    });
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
    addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
    await tester.pumpWidget(const RemoteVibeCodingApp());
    await tester.pumpAndSettle();

    MaterialApp app() => tester.widget<MaterialApp>(find.byType(MaterialApp));
    expect(app().themeMode, ThemeMode.light);
    expect(app().theme!.scaffoldBackgroundColor, const Color(0xFFF7F7F5));
    expect(app().theme!.colorScheme.primary.computeLuminance(), lessThan(0.05));

    final service = AppAppearanceSettingsService.instance;
    expect(service.themePreset.storageValue, 'paseoLight');
    await service.saveThemePreset(AppThemePreset.developerDark);
    await tester.pumpAndSettle();
    expect(app().themeMode, ThemeMode.dark);

    await service.saveThemePreset(
      AppThemePreset.fromStorageValue('paseoLight'),
    );
    await tester.pumpAndSettle();
    expect(app().theme!.scaffoldBackgroundColor, const Color(0xFFF7F7F5));
    expect((await service.loadThemePreset()).storageValue, 'paseoLight');
    expect(tester.takeException(), isNull);
  });
}
