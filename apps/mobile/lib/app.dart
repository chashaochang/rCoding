import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'build_config.dart';
import 'l10n/app_localizations.dart';
import 'l10n/app_text.dart';
import 'screens/app_shell.dart';
import 'services/app_appearance_settings_service.dart';
import 'services/relay_e2ee_session.dart';
import 'theme/app_system_ui.dart';
import 'theme/app_theme_factory.dart';
import 'theme/app_theme_tokens.dart';
import 'widgets/relay_e2ee_trust_dialog.dart';
import 'widgets/harmony_file_open_handler.dart';

class RemoteVibeCodingApp extends StatefulWidget {
  const RemoteVibeCodingApp({super.key, this.harmonyDesktop = false});

  final bool harmonyDesktop;

  @override
  State<RemoteVibeCodingApp> createState() => _RemoteVibeCodingAppState();
}

class _RemoteVibeCodingAppState extends State<RemoteVibeCodingApp> {
  final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();
  final AppAppearanceSettingsService _appearanceSettingsService =
      AppAppearanceSettingsService.instance;

  @override
  void initState() {
    super.initState();
    _appearanceSettingsService.addListener(_handleAppearanceChanged);
    _appearanceSettingsService.initialize();
    RelayE2eeSessionManager.instance.configureTrustCallbacks(
      onVerifySafetyNumber: ({
        required gatewayId,
        required safetyNumber,
        required publicKey,
      }) => showRelayE2eeVerifyDialog(
        navigatorKey: _navigatorKey,
        gatewayId: gatewayId,
        safetyNumber: safetyNumber,
      ),
      onKeyMismatch: ({
        required gatewayId,
        required expectedSafetyNumber,
        required receivedSafetyNumber,
        required expectedPublicKey,
        required receivedPublicKey,
      }) => showRelayE2eeKeyMismatchDialog(
        navigatorKey: _navigatorKey,
        gatewayId: gatewayId,
        expectedSafetyNumber: expectedSafetyNumber,
        receivedSafetyNumber: receivedSafetyNumber,
      ),
    );
  }

  @override
  void dispose() {
    _appearanceSettingsService.removeListener(_handleAppearanceChanged);
    super.dispose();
  }

  void _handleAppearanceChanged() {
    if (mounted) {
      setState(() {});
    }
  }

  double _resolveTextScale(BuildContext context) {
    final systemScale = MediaQuery.of(context).textScaler.scale(1);
    final appScale = _appearanceSettingsService.textScalePreset.scale;
    // 同时尊重系统字号与 App 内偏好，但限制极端值，避免输入栏和操作条溢出。
    return (systemScale * appScale).clamp(0.85, 1.35).toDouble();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      navigatorKey: _navigatorKey,
      title: BuildConfig.appTitle,
      debugShowCheckedModeBanner: false,
      builder: (context, child) {
        final mediaQuery = widget.harmonyDesktop
            // ArkUI 已为系统三键预留一行，嵌入层报告的顶部避让不能再占一行。
            ? MediaQuery.of(context).removePadding(removeTop: true)
            : MediaQuery.of(context);
        final overlayStyle = AppSystemUi.overlayStyleFor(
          context.appThemeTokens,
        );
        return AnnotatedRegion<SystemUiOverlayStyle>(
          value: overlayStyle,
          child: MediaQuery(
            data: mediaQuery.copyWith(
              textScaler: TextScaler.linear(_resolveTextScale(context)),
            ),
            child: HarmonyFileOpenHandler(
              navigatorKey: _navigatorKey,
              enabled: Platform.operatingSystem == 'ohos',
              child: child ?? const SizedBox.shrink(),
            ),
          ),
        );
      },
      theme: _appearanceSettingsService.themePreset == AppThemePreset.paseoLight
          ? AppThemeFactory.paseoLight()
          : AppThemeFactory.professionalLight(),
      darkTheme: AppThemeFactory.developerDark(),
      themeMode: _appearanceSettingsService.themePreset.themeMode,
      // 语言偏好为空时跟随系统；系统语言不受支持时由 Flutter 回退到中文模板。
      locale: _appearanceSettingsService.resolvedLocale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      localeResolutionCallback: (locale, supportedLocales) {
        final resolved = _resolveLocale(locale, supportedLocales);
        AppText.setResolvedLocale(resolved);
        return resolved;
      },
      home: AppShell(harmonyDesktop: widget.harmonyDesktop),
    );
  }

  Locale _resolveLocale(Locale? locale, Iterable<Locale> supportedLocales) {
    if (locale == null) {
      return const Locale('zh');
    }
    for (final supportedLocale in supportedLocales) {
      if (supportedLocale.languageCode == locale.languageCode) {
        return supportedLocale;
      }
    }
    return const Locale('zh');
  }
}
