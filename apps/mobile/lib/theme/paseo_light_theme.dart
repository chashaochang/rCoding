import 'package:flutter/material.dart';

import 'app_composer_theme.dart';
import 'app_layout_tokens.dart';
import 'app_modal_style.dart';
import 'app_settings_theme.dart';
import 'app_theme_tokens.dart';

/// Codex 浅色：用清晰的白底和克制中性色建立层次，彩色仅承担语义状态。
abstract final class PaseoLightTheme {
  static final tokens = AppThemeTokens.professionalLight.copyWith(
    pageBackground: const Color(0xFFFFFFFF),
    pageBackgroundAlt: const Color(0xFFF7F7F7),
    surface: const Color(0xFFFFFFFF),
    surfaceSoft: const Color(0xFFF7F7F7),
    surfaceRaised: const Color(0xFFECECEC),
    primary: const Color(0xFF202124),
    primarySoft: const Color(0xFFF0F0F0),
    accent: const Color(0xFF62656A),
    accentSoft: const Color(0xFFF4F4F4),
    textPrimary: const Color(0xFF202124),
    textSecondary: const Color(0xFF5F6368),
    // 中性灰仍保持小字号对比度，图标与次要信息不使用低对比浅灰。
    textMuted: const Color(0xFF696E73),
    border: const Color(0xFFE5E5E5),
    shadow: const Color(0xFF202124),
    neutral: const Color(0xFF696E73),
    neutralSoft: const Color(0xFFF2F2F2),
    success: const Color(0xFF20744A),
    successSoft: const Color(0xFFF0F8F3),
    warning: const Color(0xFF946000),
    warningSoft: const Color(0xFFFFF8EB),
    warningBorder: const Color(0xFFF0DFC0),
    danger: const Color(0xFFB04138),
    dangerSoft: const Color(0xFFFCF2F1),
    dangerBorder: const Color(0xFFEED6D3),
    commandGit: const Color(0xFF57554F),
    commandShell: const Color(0xFF45433F),
    commandDiff: const Color(0xFF20744A),
    mascotWorking: const AppMascotTokens(
      halo: Color(0xFFE7E4DE),
      start: Color(0xFFF8F7F4),
      middle: Color(0xFFBDB9B0),
      end: Color(0xFF68655F),
      shadow: Color(0xFF2E2D2A),
      badge: Color(0xFFF0EFEB),
      eye: Color(0xFF20201E),
    ),
  );

  static ThemeData apply(ThemeData base) {
    const controlShape = StadiumBorder();
    const panelShape = RoundedRectangleBorder(
      borderRadius: AppLayoutTokens.panelRadius,
    );
    final scheme = base.colorScheme.copyWith(
      onPrimary: const Color(0xFFF9F8F5),
      primaryContainer: tokens.primarySoft,
      onPrimaryContainer: tokens.primary,
      onSecondary: Colors.white,
      secondaryContainer: tokens.accentSoft,
      onSecondaryContainer: tokens.accent,
      tertiary: tokens.accent,
      onTertiary: Colors.white,
      tertiaryContainer: tokens.neutralSoft,
      onTertiaryContainer: tokens.textPrimary,
      errorContainer: tokens.dangerSoft,
      onErrorContainer: tokens.danger,
      onError: Colors.white,
      surfaceDim: const Color(0xFFE5E3DE),
      surfaceBright: Colors.white,
      surfaceContainerLowest: Colors.white,
      surfaceContainerLow: const Color(0xFFFAF9F7),
      surfaceContainer: tokens.surfaceSoft,
      surfaceContainerHigh: const Color(0xFFEFEEE9),
      surfaceContainerHighest: const Color(0xFFE7E5E0),
      surfaceTint: Colors.transparent,
      inverseSurface: tokens.primary,
      onInverseSurface: const Color(0xFFF9F8F5),
      inversePrimary: const Color(0xFFE7E5E0),
      shadow: tokens.shadow,
    );
    BoxDecoration composer(Color border, double opacity) => BoxDecoration(
      color: tokens.surface,
      borderRadius: const BorderRadius.all(
        Radius.circular(AppLayoutTokens.radiusSheet),
      ),
      border: Border.all(color: border),
      boxShadow: [
        BoxShadow(
          color: tokens.shadow.withValues(alpha: opacity),
          blurRadius: 12,
          offset: const Offset(0, 4),
        ),
      ],
    );

    return base.copyWith(
      colorScheme: scheme,
      textTheme: base.textTheme.copyWith(
        headlineMedium: base.textTheme.headlineMedium?.copyWith(
          fontWeight: FontWeight.w600,
          letterSpacing: -0.5,
        ),
        headlineSmall: base.textTheme.headlineSmall?.copyWith(
          fontWeight: FontWeight.w600,
        ),
        titleLarge: base.textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w600,
          letterSpacing: -0.3,
        ),
        labelLarge: base.textTheme.labelLarge?.copyWith(
          fontWeight: FontWeight.w500,
        ),
      ),
      extensions: [
        tokens,
        const AppSettingsTheme(panelAsCard: false, plainRows: true),
        AppComposerTheme(
          idle: composer(tokens.border.withValues(alpha: 0.38), 0.045),
          focused: composer(tokens.primary.withValues(alpha: 0.18), 0.075),
        ),
      ],
      cardTheme: base.cardTheme.copyWith(
        color: tokens.surface,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        elevation: 0,
        clipBehavior: Clip.antiAlias,
        shape: panelShape,
      ),
      dialogTheme: AppModalStyle.dialogTheme(tokens),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: tokens.primary,
          foregroundColor: Colors.white,
          minimumSize: const Size(44, 44),
          elevation: 0,
          shape: controlShape,
        ),
      ),
      inputDecorationTheme: base.inputDecorationTheme.copyWith(
        fillColor: tokens.surfaceSoft,
        hintStyle: TextStyle(color: tokens.textMuted),
        focusedBorder: OutlineInputBorder(
          borderRadius: AppLayoutTokens.controlRadius,
          borderSide: BorderSide(color: tokens.primary.withValues(alpha: 0.38)),
        ),
      ),
      textSelectionTheme: TextSelectionThemeData(
        cursorColor: tokens.primary,
        selectionColor: tokens.primary.withValues(alpha: 0.12),
        selectionHandleColor: tokens.primary,
      ),
      popupMenuTheme: AppModalStyle.popupMenuTheme(tokens),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: tokens.surface,
        surfaceTintColor: Colors.transparent,
        indicatorColor: tokens.primarySoft,
        elevation: 0,
      ),
      dividerTheme: DividerThemeData(
        color: tokens.border.withValues(alpha: 0.62),
      ),
    );
  }
}
