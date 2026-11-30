import 'package:flutter/material.dart';

@immutable
class AppThemeTokens extends ThemeExtension<AppThemeTokens> {
  const AppThemeTokens({
    required this.pageBackground,
    required this.pageBackgroundAlt,
    required this.surface,
    required this.surfaceSoft,
    required this.surfaceRaised,
    required this.primary,
    required this.primarySoft,
    required this.accent,
    required this.accentSoft,
    required this.warning,
    required this.warningSoft,
    required this.warningBorder,
    required this.success,
    required this.successSoft,
    required this.danger,
    required this.dangerSoft,
    required this.dangerBorder,
    required this.textPrimary,
    required this.textSecondary,
    required this.textMuted,
    required this.border,
    required this.shadow,
    required this.neutral,
    required this.neutralSoft,
    required this.commandGit,
    required this.commandShell,
    required this.commandDiff,
    required this.onDarkAction,
    required this.mascotIdle,
    required this.mascotWorking,
    required this.mascotWaiting,
    required this.mascotError,
  });

  final Color pageBackground;
  final Color pageBackgroundAlt;
  final Color surface;
  final Color surfaceSoft;
  final Color surfaceRaised;
  final Color primary;
  final Color primarySoft;
  final Color accent;
  final Color accentSoft;
  final Color warning;
  final Color warningSoft;
  final Color warningBorder;
  final Color success;
  final Color successSoft;
  final Color danger;
  final Color dangerSoft;
  final Color dangerBorder;
  final Color textPrimary;
  final Color textSecondary;
  final Color textMuted;
  final Color border;
  final Color shadow;
  final Color neutral;
  final Color neutralSoft;
  final Color commandGit;
  final Color commandShell;
  final Color commandDiff;
  final Color onDarkAction;
  final AppMascotTokens mascotIdle;
  final AppMascotTokens mascotWorking;
  final AppMascotTokens mascotWaiting;
  final AppMascotTokens mascotError;

  static const professionalLight = AppThemeTokens(
    pageBackground: Color(0xFFF5F7FA),
    pageBackgroundAlt: Color(0xFFEDF2F7),
    surface: Color(0xFFFFFFFF),
    surfaceSoft: Color(0xFFF3F6FA),
    surfaceRaised: Color(0xFFFFFFFF),
    primary: Color(0xFF2563EB),
    primarySoft: Color(0xFFEAF2FF),
    accent: Color(0xFF334155),
    accentSoft: Color(0xFFE8EEF6),
    warning: Color(0xFFD97706),
    warningSoft: Color(0xFFFFF7ED),
    warningBorder: Color(0xFFFED7AA),
    success: Color(0xFF16A34A),
    successSoft: Color(0xFFECFDF3),
    danger: Color(0xFFDC2626),
    dangerSoft: Color(0xFFFEF2F2),
    dangerBorder: Color(0xFFFECACA),
    textPrimary: Color(0xFF111827),
    textSecondary: Color(0xFF475569),
    textMuted: Color(0xFF64748B),
    border: Color(0xFFD8E0EA),
    shadow: Color(0xFF111827),
    neutral: Color(0xFF64748B),
    neutralSoft: Color(0xFFF1F5FA),
    commandGit: Color(0xFF2563EB),
    commandShell: Color(0xFF334155),
    commandDiff: Color(0xFF0891B2),
    onDarkAction: Color(0xFFFFFFFF),
    mascotIdle: AppMascotTokens(
      halo: Color(0xFFB8EAD8),
      start: Color(0xFFE8FFF5),
      middle: Color(0xFF9FE7C8),
      end: Color(0xFF3A9F7F),
      shadow: Color(0xFF2F7D66),
      badge: Color(0xFFD7F8C7),
      eye: Color(0xFF315D52),
    ),
    mascotWorking: AppMascotTokens(
      halo: Color(0xFFBFD3FF),
      start: Color(0xFFEAF1FF),
      middle: Color(0xFF3775FF),
      end: Color(0xFF2563EB),
      shadow: Color(0xFF1D4ED8),
      badge: Color(0xFFE8EEF7),
      eye: Color(0xFF111827),
    ),
    mascotWaiting: AppMascotTokens(
      halo: Color(0xFFFFC46B),
      start: Color(0xFFFFF2CC),
      middle: Color(0xFFF59E0B),
      end: Color(0xFFD97706),
      shadow: Color(0xFFB45309),
      badge: Color(0xFFFF8A65),
      eye: Color(0xFF6F3F00),
    ),
    mascotError: AppMascotTokens(
      halo: Color(0xFFDC2626),
      start: Color(0xFFFEF2F2),
      middle: Color(0xFFFB7185),
      end: Color(0xFFDC2626),
      shadow: Color(0xFFDC2626),
      badge: Color(0xFFFFD0CC),
      eye: Color(0xFF6B1A14),
    ),
  );

  static const developerDark = AppThemeTokens(
    pageBackground: Color(0xFF0B1020),
    pageBackgroundAlt: Color(0xFF101827),
    surface: Color(0xFF111827),
    surfaceSoft: Color(0xFF172033),
    surfaceRaised: Color(0xFF111827),
    primary: Color(0xFF38BDF8),
    primarySoft: Color(0xFF102A3A),
    accent: Color(0xFF22D3EE),
    accentSoft: Color(0xFF123B49),
    warning: Color(0xFFF59E0B),
    warningSoft: Color(0xFF3A2A10),
    warningBorder: Color(0xFF7C4A03),
    success: Color(0xFF34D399),
    successSoft: Color(0xFF123629),
    danger: Color(0xFFFB7185),
    dangerSoft: Color(0xFF421820),
    dangerBorder: Color(0xFF7F1D1D),
    textPrimary: Color(0xFFE5EDF7),
    textSecondary: Color(0xFFCBD5E1),
    textMuted: Color(0xFF94A3B8),
    border: Color(0xFF263244),
    shadow: Color(0xFF000000),
    neutral: Color(0xFF94A3B8),
    neutralSoft: Color(0xFF1E293B),
    commandGit: Color(0xFF38BDF8),
    commandShell: Color(0xFF22D3EE),
    commandDiff: Color(0xFFA78BFA),
    onDarkAction: Color(0xFF0B1020),
    mascotIdle: AppMascotTokens(
      halo: Color(0xFF22C55E),
      start: Color(0xFF123629),
      middle: Color(0xFF34D399),
      end: Color(0xFF16A34A),
      shadow: Color(0xFF052E16),
      badge: Color(0xFF14532D),
      eye: Color(0xFFE5EDF7),
    ),
    mascotWorking: AppMascotTokens(
      halo: Color(0xFF22D3EE),
      start: Color(0xFF123B49),
      middle: Color(0xFF22D3EE),
      end: Color(0xFF0891B2),
      shadow: Color(0xFF083344),
      badge: Color(0xFF3A2A10),
      eye: Color(0xFFE5EDF7),
    ),
    mascotWaiting: AppMascotTokens(
      halo: Color(0xFFF59E0B),
      start: Color(0xFF3A2A10),
      middle: Color(0xFFF59E0B),
      end: Color(0xFFD97706),
      shadow: Color(0xFF451A03),
      badge: Color(0xFF421820),
      eye: Color(0xFFFFF7ED),
    ),
    mascotError: AppMascotTokens(
      halo: Color(0xFFFB7185),
      start: Color(0xFF421820),
      middle: Color(0xFFFB7185),
      end: Color(0xFFDC2626),
      shadow: Color(0xFF450A0A),
      badge: Color(0xFF7F1D1D),
      eye: Color(0xFFFFE4E6),
    ),
  );

  @override
  AppThemeTokens copyWith({
    Color? pageBackground,
    Color? pageBackgroundAlt,
    Color? surface,
    Color? surfaceSoft,
    Color? surfaceRaised,
    Color? primary,
    Color? primarySoft,
    Color? accent,
    Color? accentSoft,
    Color? warning,
    Color? warningSoft,
    Color? warningBorder,
    Color? success,
    Color? successSoft,
    Color? danger,
    Color? dangerSoft,
    Color? dangerBorder,
    Color? textPrimary,
    Color? textSecondary,
    Color? textMuted,
    Color? border,
    Color? shadow,
    Color? neutral,
    Color? neutralSoft,
    Color? commandGit,
    Color? commandShell,
    Color? commandDiff,
    Color? onDarkAction,
    AppMascotTokens? mascotIdle,
    AppMascotTokens? mascotWorking,
    AppMascotTokens? mascotWaiting,
    AppMascotTokens? mascotError,
  }) {
    return AppThemeTokens(
      pageBackground: pageBackground ?? this.pageBackground,
      pageBackgroundAlt: pageBackgroundAlt ?? this.pageBackgroundAlt,
      surface: surface ?? this.surface,
      surfaceSoft: surfaceSoft ?? this.surfaceSoft,
      surfaceRaised: surfaceRaised ?? this.surfaceRaised,
      primary: primary ?? this.primary,
      primarySoft: primarySoft ?? this.primarySoft,
      accent: accent ?? this.accent,
      accentSoft: accentSoft ?? this.accentSoft,
      warning: warning ?? this.warning,
      warningSoft: warningSoft ?? this.warningSoft,
      warningBorder: warningBorder ?? this.warningBorder,
      success: success ?? this.success,
      successSoft: successSoft ?? this.successSoft,
      danger: danger ?? this.danger,
      dangerSoft: dangerSoft ?? this.dangerSoft,
      dangerBorder: dangerBorder ?? this.dangerBorder,
      textPrimary: textPrimary ?? this.textPrimary,
      textSecondary: textSecondary ?? this.textSecondary,
      textMuted: textMuted ?? this.textMuted,
      border: border ?? this.border,
      shadow: shadow ?? this.shadow,
      neutral: neutral ?? this.neutral,
      neutralSoft: neutralSoft ?? this.neutralSoft,
      commandGit: commandGit ?? this.commandGit,
      commandShell: commandShell ?? this.commandShell,
      commandDiff: commandDiff ?? this.commandDiff,
      onDarkAction: onDarkAction ?? this.onDarkAction,
      mascotIdle: mascotIdle ?? this.mascotIdle,
      mascotWorking: mascotWorking ?? this.mascotWorking,
      mascotWaiting: mascotWaiting ?? this.mascotWaiting,
      mascotError: mascotError ?? this.mascotError,
    );
  }

  @override
  AppThemeTokens lerp(ThemeExtension<AppThemeTokens>? other, double t) {
    if (other is! AppThemeTokens) {
      return this;
    }

    Color blend(Color a, Color b) => Color.lerp(a, b, t) ?? a;

    return AppThemeTokens(
      pageBackground: blend(pageBackground, other.pageBackground),
      pageBackgroundAlt: blend(pageBackgroundAlt, other.pageBackgroundAlt),
      surface: blend(surface, other.surface),
      surfaceSoft: blend(surfaceSoft, other.surfaceSoft),
      surfaceRaised: blend(surfaceRaised, other.surfaceRaised),
      primary: blend(primary, other.primary),
      primarySoft: blend(primarySoft, other.primarySoft),
      accent: blend(accent, other.accent),
      accentSoft: blend(accentSoft, other.accentSoft),
      warning: blend(warning, other.warning),
      warningSoft: blend(warningSoft, other.warningSoft),
      warningBorder: blend(warningBorder, other.warningBorder),
      success: blend(success, other.success),
      successSoft: blend(successSoft, other.successSoft),
      danger: blend(danger, other.danger),
      dangerSoft: blend(dangerSoft, other.dangerSoft),
      dangerBorder: blend(dangerBorder, other.dangerBorder),
      textPrimary: blend(textPrimary, other.textPrimary),
      textSecondary: blend(textSecondary, other.textSecondary),
      textMuted: blend(textMuted, other.textMuted),
      border: blend(border, other.border),
      shadow: blend(shadow, other.shadow),
      neutral: blend(neutral, other.neutral),
      neutralSoft: blend(neutralSoft, other.neutralSoft),
      commandGit: blend(commandGit, other.commandGit),
      commandShell: blend(commandShell, other.commandShell),
      commandDiff: blend(commandDiff, other.commandDiff),
      onDarkAction: blend(onDarkAction, other.onDarkAction),
      mascotIdle: mascotIdle.lerp(other.mascotIdle, t),
      mascotWorking: mascotWorking.lerp(other.mascotWorking, t),
      mascotWaiting: mascotWaiting.lerp(other.mascotWaiting, t),
      mascotError: mascotError.lerp(other.mascotError, t),
    );
  }
}

@immutable
class AppMascotTokens {
  const AppMascotTokens({
    required this.halo,
    required this.start,
    required this.middle,
    required this.end,
    required this.shadow,
    required this.badge,
    required this.eye,
  });

  final Color halo;
  final Color start;
  final Color middle;
  final Color end;
  final Color shadow;
  final Color badge;
  final Color eye;

  AppMascotTokens lerp(AppMascotTokens other, double t) {
    Color blend(Color a, Color b) => Color.lerp(a, b, t) ?? a;

    return AppMascotTokens(
      halo: blend(halo, other.halo),
      start: blend(start, other.start),
      middle: blend(middle, other.middle),
      end: blend(end, other.end),
      shadow: blend(shadow, other.shadow),
      badge: blend(badge, other.badge),
      eye: blend(eye, other.eye),
    );
  }
}

extension AppThemeTokensContext on BuildContext {
  AppThemeTokens get appThemeTokens =>
      Theme.of(this).extension<AppThemeTokens>() ??
      AppThemeTokens.professionalLight;
}
