import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_layout_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_settings_theme.dart';
import 'package:remote_vibecoding_mobile/theme/paseo_light_theme.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('Codex 风格文字、状态和主按钮保持可读对比度', () {
    final tokens = PaseoLightTheme.tokens;
    final scheme = AppThemeFactory.paseoLight().colorScheme;
    final pairs = <(Color, Color)>[
      (tokens.textPrimary, tokens.pageBackground),
      (tokens.textSecondary, tokens.surfaceSoft),
      (tokens.textMuted, tokens.surfaceSoft),
      (scheme.onPrimary, scheme.primary),
      (scheme.onPrimaryContainer, scheme.primaryContainer),
      (scheme.onSecondaryContainer, scheme.secondaryContainer),
      (tokens.success, tokens.successSoft),
      (tokens.warning, tokens.warningSoft),
      (tokens.danger, tokens.dangerSoft),
    ];
    for (final (foreground, background) in pairs) {
      final a = foreground.computeLuminance();
      final b = background.computeLuminance();
      final ratio = a > b ? (a + 0.05) / (b + 0.05) : (b + 0.05) / (a + 0.05);
      expect(
        ratio,
        greaterThanOrEqualTo(4.5),
        reason: '$foreground / $background',
      );
    }
  });

  test('Codex 风格使用白底中性色层级和统一组件圆角', () {
    final tokens = PaseoLightTheme.tokens;
    final theme = AppThemeFactory.paseoLight();

    expect(tokens.pageBackground, Colors.white);
    expect(tokens.surface, Colors.white);
    expect(tokens.surfaceSoft, const Color(0xFFF7F7F7));
    expect(tokens.pageBackground, tokens.surface);
    expect(theme.scaffoldBackgroundColor, tokens.pageBackground);

    final cardShape = theme.cardTheme.shape! as RoundedRectangleBorder;
    expect(theme.cardTheme.color, tokens.surface);
    expect(theme.cardTheme.elevation, 0);
    expect(theme.cardTheme.shadowColor, Colors.transparent);
    expect(cardShape.borderRadius, AppLayoutTokens.panelRadius);
    expect(cardShape.side, BorderSide.none);

    final popupShape = theme.popupMenuTheme.shape! as RoundedRectangleBorder;
    expect(theme.popupMenuTheme.color, tokens.surface);
    expect(theme.popupMenuTheme.elevation, 3);
    expect(popupShape.borderRadius, BorderRadius.circular(24));
    expect(popupShape.side, BorderSide.none);

    final focusedBorder =
        theme.inputDecorationTheme.focusedBorder! as OutlineInputBorder;
    expect(theme.inputDecorationTheme.fillColor, tokens.surfaceSoft);
    expect(focusedBorder.borderRadius, AppLayoutTokens.controlRadius);
    expect(
      focusedBorder.borderSide.color,
      tokens.primary.withValues(alpha: 0.38),
    );

    final dialogShape = theme.dialogTheme.shape! as RoundedRectangleBorder;
    expect(theme.dialogTheme.backgroundColor, tokens.surface);
    expect(dialogShape.borderRadius, BorderRadius.circular(24));
    expect(dialogShape.side, BorderSide.none);
  });

  testWidgets('Codex 风格设置使用扁平列表，其他主题保留原样', (tester) async {
    Future<void> pumpPanel(ThemeData theme) {
      return tester.pumpWidget(
        MaterialApp(
          theme: theme,
          themeAnimationDuration: Duration.zero,
          home: const Scaffold(
            body: SettingsPanel(
              key: ValueKey('settings-panel-surface'),
              children: [
                SettingsInfoRow(icon: Icons.info_outline, title: '信息'),
              ],
            ),
          ),
        ),
      );
    }

    await pumpPanel(AppThemeFactory.paseoLight());
    expect(find.byType(Card), findsNothing);
    final codexSettingsTheme = Theme.of(
      tester.element(find.byKey(const ValueKey('settings-panel-surface'))),
    ).extension<AppSettingsTheme>();
    expect(codexSettingsTheme?.plainRows, isTrue);
    final codexIcon = tester.widget<Icon>(find.byIcon(Icons.info_outline));
    expect(codexIcon.size, 24);
    expect(
      codexIcon.color,
      AppThemeFactory.paseoLight().colorScheme.onSurfaceVariant,
    );
    await pumpPanel(AppThemeFactory.professionalLight());
    expect(find.byType(Card), findsNothing);
    final professionalSettingsTheme = Theme.of(
      tester.element(find.byKey(const ValueKey('settings-panel-surface'))),
    ).extension<AppSettingsTheme>();
    expect(professionalSettingsTheme, isNull);
    final professionalIcon = tester.widget<Icon>(
      find.byIcon(Icons.info_outline),
    );
    expect(professionalIcon.size, 18);
    expect(
      professionalIcon.color,
      AppThemeFactory.professionalLight().colorScheme.primary,
    );
    final lightMaterial = tester.widget<Material>(
      find.descendant(
        of: find.byKey(const ValueKey('settings-panel-surface')),
        matching: find.byType(Material),
      ),
    );
    expect(lightMaterial.color, AppThemeTokens.professionalLight.surface);
    expect(lightMaterial.elevation, 0);
  });

  for (final width in [320.0, 390.0, 430.0]) {
    testWidgets('Codex 风格输入框在 $width 宽大字号下可聚焦与发送', (tester) async {
      SharedPreferences.setMockInitialValues({});
      AppText.setLocalePreset(AppLocalePreset.zh);
      tester.view.physicalSize = Size(width, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      var submitted = '';
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.paseoLight(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(1.3)),
            child: child!,
          ),
          home: Scaffold(
            bottomNavigationBar: SessionInputBar(
              controller: controller,
              enabled: true,
              submitting: false,
              statusText: '就绪',
              actionLabel: '发送',
              onSubmit: () => submitted = controller.text,
            ),
          ),
        ),
      );
      // 状态指示器有持续动画，只等待主题与输入区的有限过渡。
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      final surface = find.byKey(const ValueKey('session-input-surface'));
      BoxDecoration surfaceDecoration() =>
          tester.widget<AnimatedContainer>(surface).decoration!
              as BoxDecoration;
      final idleDecoration = surfaceDecoration();
      final capsuleRadius = idleDecoration.borderRadius! as BorderRadius;
      void expectActionFitsCapsule() {
        final surfaceRect = tester.getRect(surface);
        final actionRect = tester.getRect(find.byType(FilledButton));
        final rightInset = surfaceRect.right - actionRect.right;
        expect(actionRect.width, greaterThanOrEqualTo(48));
        expect(actionRect.width, closeTo(actionRect.height, 0.01));
        expect(actionRect.top - surfaceRect.top, closeTo(rightInset, 0.01));
        expect(
          surfaceRect.bottom - actionRect.bottom,
          closeTo(rightInset, 0.01),
        );
      }

      expectActionFitsCapsule();
      expect(
        capsuleRadius.topLeft.x,
        greaterThanOrEqualTo(tester.getSize(surface).height / 2),
      );
      expect(idleDecoration.border!.top.color, Colors.transparent);
      final field = find.byKey(const ValueKey('session-composer-text-field'));
      final hint = tester
          .widget<TextField>(field)
          .decoration!
          .hintStyle!
          .color!;
      final effectiveHint = Color.alphaBlend(hint, Colors.white);
      expect(
        1.05 / (effectiveHint.computeLuminance() + 0.05),
        greaterThanOrEqualTo(4.5),
      );
      await tester.tap(field);
      await tester.enterText(field, '检查项目目录');
      // 状态指示器有持续动画，只等待主题与输入区的有限过渡。
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      final decorator = tester.widget<InputDecorator>(
        find.descendant(of: field, matching: find.byType(InputDecorator)),
      );
      expect(decorator.isFocused, isTrue);
      expect(decorator.decoration.focusedBorder, InputBorder.none);
      expect(decorator.decoration.fillColor, Colors.transparent);
      expectActionFitsCapsule();
      expect(
        capsuleRadius.topLeft.x,
        greaterThanOrEqualTo(tester.getSize(surface).height / 2),
      );
      expect(
        surfaceDecoration().border!.top.color,
        PaseoLightTheme.tokens.primary.withValues(alpha: 0.20),
      );
      await tester.tap(find.byTooltip('发送'));
      await tester.pump();
      expect(submitted, '检查项目目录');
      await tester.enterText(field, '第一行\n第二行\n第三行');
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(surfaceDecoration().borderRadius, capsuleRadius);
      expect(
        tester.getSize(surface).height,
        greaterThan(capsuleRadius.topLeft.x * 2),
      );
      expect(tester.takeException(), isNull);
    });
  }
}
