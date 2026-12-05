import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/screens/experience_preferences_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const soundCueChannel = MethodChannel('rcoding/sound_cue');
  const backgroundGuardChannel = MethodChannel('rcoding/background_guard');
  const sessionOverlayChannel = MethodChannel('rcoding/session_overlay');

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(soundCueChannel, (call) async {
          return {'required': false, 'granted': true};
        });
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(backgroundGuardChannel, (call) async {
          return {
            'supported': true,
            'enabled': false,
            'running': false,
            'message': '后台守候未开启',
          };
        });
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(sessionOverlayChannel, (call) async {
          return {
            'supported': true,
            'permissionGranted': false,
            'enabled': false,
            'running': false,
            'message': '未显示在其他应用上层',
          };
        });
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(soundCueChannel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(backgroundGuardChannel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(sessionOverlayChannel, null);
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('体验偏好展示并保存字体大小档位', (tester) async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
      'app_text_scale_preset': 'large',
    });

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();

    expect(find.text('显示'), findsOneWidget);
    expect(find.text('界面主题'), findsOneWidget);
    expect(find.text('字体大小'), findsOneWidget);
    expect(find.text('大'), findsOneWidget);

    expect(find.text('小'), findsOneWidget);
    expect(find.text('标准'), findsOneWidget);
    expect(find.text('使用 rCoding 默认字号。'), findsOneWidget);

    await tester.scrollUntilVisible(
      find.text('标准'),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('标准'));
    await tester.pumpAndSettle();

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_text_scale_preset'), 'standard');
  });

  testWidgets('体验偏好展示并保存界面主题', (tester) async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
      'app_text_scale_preset': 'standard',
    });

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();

    expect(find.text('专业浅色'), findsOneWidget);
    expect(find.text('开发者深色'), findsOneWidget);
    expect(find.text('跟随系统'), findsNWidgets(2));

    await tester.tap(find.text('自动匹配手机的浅色或深色外观。'));
    await tester.pumpAndSettle();

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_theme_preset'), 'system');
  });

  testWidgets('小屏大字号可选择并保存 Codex 风格主题', (tester) async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
      'app_locale_preset': 'zh',
    });
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.3)),
          child: child!,
        ),
        home: const ExperiencePreferencesScreen(),
      ),
    );
    await tester.pumpAndSettle();
    final option = find.text('Codex 风格');
    expect(option, findsOneWidget);
    await tester.ensureVisible(option);
    await tester.pumpAndSettle();
    await tester.tap(option);
    await tester.pumpAndSettle();

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_theme_preset'), 'paseoLight');
    expect(tester.takeException(), isNull);
  });

  testWidgets('Android 展示会话快速切换和系统悬浮开关', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('会话快速切换'),
      500,
      scrollable: find.byType(Scrollable).first,
    );

    expect(find.text('会话快速切换'), findsOneWidget);
    expect(find.text('显示在其他应用上层'), findsOneWidget);
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('iOS 只展示 App 内会话快速切换开关', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('会话快速切换'),
      500,
      scrollable: find.byType(Scrollable).first,
    );

    expect(find.text('会话快速切换'), findsOneWidget);
    expect(find.text('显示在其他应用上层'), findsNothing);
    debugDefaultTargetPlatformOverride = null;
  });
}
