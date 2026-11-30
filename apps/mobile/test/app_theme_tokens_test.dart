import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_layout_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';

void main() {
  test('professional light theme uses logo blue low-color palette', () {
    const tokens = AppThemeTokens.professionalLight;

    expect(tokens.pageBackground, const Color(0xFFF5F7FA));
    expect(tokens.pageBackgroundAlt, const Color(0xFFEDF2F7));
    expect(tokens.surfaceSoft, const Color(0xFFF3F6FA));
    expect(tokens.surfaceRaised, Colors.white);
    expect(tokens.primary, const Color(0xFF2563EB));
    expect(tokens.accent, const Color(0xFF334155));
    expect(tokens.accentSoft, const Color(0xFFE8EEF6));
    expect(tokens.textPrimary, const Color(0xFF111827));
    expect(tokens.textSecondary, const Color(0xFF475569));
    expect(tokens.textMuted, const Color(0xFF64748B));
    expect(tokens.border, const Color(0xFFD8E0EA));
    expect(tokens.commandGit, const Color(0xFF2563EB));
    expect(tokens.commandShell, const Color(0xFF334155));
    expect(tokens.commandDiff, const Color(0xFF0891B2));
    expect(tokens.mascotWorking.end, const Color(0xFF2563EB));
  });

  test(
    'professional light ThemeData exposes logo palette through ColorScheme',
    () {
      final theme = AppThemeFactory.professionalLight();

      expect(theme.colorScheme.primary, const Color(0xFF2563EB));
      expect(theme.colorScheme.secondary, const Color(0xFF334155));
      expect(theme.colorScheme.surface, Colors.white);
      expect(theme.colorScheme.onSurface, const Color(0xFF111827));
      expect(theme.colorScheme.outline, const Color(0xFFD8E0EA));
      expect(theme.textTheme.bodyMedium?.fontFamily, 'AlibabaPuHuiTi');
      expect(theme.textTheme.titleLarge?.fontWeight, FontWeight.w700);
      expect(theme.textTheme.labelLarge?.fontWeight, FontWeight.w600);
    },
  );

  test('layout tokens keep spacing and radius on a four point grid', () {
    expect(AppLayoutTokens.spaceXs, 4);
    expect(AppLayoutTokens.spaceSm, 8);
    expect(AppLayoutTokens.spaceMd, 12);
    expect(AppLayoutTokens.spaceLg, 16);
    expect(AppLayoutTokens.spaceXl, 24);
    expect(AppLayoutTokens.radiusControl, 12);
    expect(AppLayoutTokens.radiusPanel, 16);
    expect(AppLayoutTokens.minimumTouchTarget, 44);
  });
}
