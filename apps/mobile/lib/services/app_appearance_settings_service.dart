import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../l10n/app_locale_preset.dart';
import '../l10n/app_text.dart';

enum AppThemePreset {
  system('system', ThemeMode.system),
  professionalLight('professionalLight', ThemeMode.light),
  paseoLight('paseoLight', ThemeMode.light),
  developerDark('developerDark', ThemeMode.dark);

  const AppThemePreset(this.storageValue, this.themeMode);

  final String storageValue;
  final ThemeMode themeMode;

  String get label {
    return switch (this) {
      AppThemePreset.system => AppText.current('跟随系统'),
      AppThemePreset.professionalLight => AppText.current('专业浅色'),
      AppThemePreset.paseoLight => AppText.current('Codex 风格'),
      AppThemePreset.developerDark => AppText.current('开发者深色'),
    };
  }

  String get description {
    return switch (this) {
      AppThemePreset.system => AppText.current('自动匹配手机的浅色或深色外观。'),
      AppThemePreset.professionalLight => AppText.current('清爽、可信，适合产品截图和日常使用。'),
      AppThemePreset.paseoLight => AppText.current('清爽白底与简洁列表，专注对话与代码。'),
      AppThemePreset.developerDark => AppText.current('低眩光工作台，适合长任务监控和夜间使用。'),
    };
  }

  static AppThemePreset fromStorageValue(String? value) {
    final normalized = value?.trim();
    for (final preset in values) {
      if (preset.storageValue == normalized) {
        return preset;
      }
    }

    // 兼容试验期或手工写入的旧值；新增主题通过上方稳定存储值独立恢复。
    return switch (normalized) {
      'dark' ||
      'developer' ||
      'developerDark' ||
      'midnight' ||
      'terminal' ||
      'black' => AppThemePreset.developerDark,
      _ => AppThemePreset.professionalLight,
    };
  }
}

enum AppTextScalePreset {
  small('small', 0.92),
  standard('standard', 1.0),
  large('large', 1.12),
  extraLarge('extraLarge', 1.24);

  const AppTextScalePreset(this.storageValue, this.scale);

  final String storageValue;
  final double scale;

  String get label {
    return switch (this) {
      AppTextScalePreset.small => AppText.current('小'),
      AppTextScalePreset.standard => AppText.current('标准'),
      AppTextScalePreset.large => AppText.current('大'),
      AppTextScalePreset.extraLarge => AppText.current('特大'),
    };
  }

  String get description {
    return switch (this) {
      AppTextScalePreset.small => AppText.current('更紧凑，适合小屏或信息密度优先。'),
      AppTextScalePreset.standard => AppText.current('使用 rCoding 默认字号。'),
      AppTextScalePreset.large => AppText.current('提高会话正文和设置页阅读舒适度。'),
      AppTextScalePreset.extraLarge => AppText.current('适合长文本阅读，界面会保留换行空间。'),
    };
  }

  static AppTextScalePreset fromStorageValue(String? value) {
    for (final preset in values) {
      if (preset.storageValue == value) {
        return preset;
      }
    }
    return AppTextScalePreset.standard;
  }
}

class AppAppearanceSettingsService extends ChangeNotifier {
  AppAppearanceSettingsService._();

  static final AppAppearanceSettingsService instance =
      AppAppearanceSettingsService._();
  static const String _themePresetKey = 'app_theme_preset';
  static const List<String> _legacyThemePresetKeys = <String>[
    'app_theme_mode',
    'app_theme_style',
  ];
  static const String _textScalePresetKey = 'app_text_scale_preset';
  static const String _localePresetKey = 'app_locale_preset';

  AppThemePreset _themePreset = AppThemePreset.system;
  AppTextScalePreset _textScalePreset = AppTextScalePreset.standard;
  AppLocalePreset _localePreset = AppLocalePreset.system;

  AppThemePreset get themePreset => _themePreset;
  AppTextScalePreset get textScalePreset => _textScalePreset;
  AppLocalePreset get localePreset => _localePreset;
  Locale? get resolvedLocale => _localePreset.locale;

  Future<void> initialize() async {
    _themePreset = await loadThemePreset();
    _textScalePreset = await loadTextScalePreset();
    _localePreset = await loadLocalePreset();
    AppText.setLocalePreset(_localePreset);
    notifyListeners();
  }

  Future<AppThemePreset> loadThemePreset() async {
    final preferences = await SharedPreferences.getInstance();
    final storedValue = preferences.getString(_themePresetKey);
    if (storedValue != null) {
      return AppThemePreset.fromStorageValue(storedValue);
    }
    for (final legacyKey in _legacyThemePresetKeys) {
      final legacyValue = preferences.getString(legacyKey);
      if (legacyValue != null) {
        return AppThemePreset.fromStorageValue(legacyValue);
      }
    }
    return AppThemePreset.system;
  }

  Future<AppTextScalePreset> loadTextScalePreset() async {
    final preferences = await SharedPreferences.getInstance();
    return AppTextScalePreset.fromStorageValue(
      preferences.getString(_textScalePresetKey),
    );
  }

  Future<AppLocalePreset> loadLocalePreset() async {
    final preferences = await SharedPreferences.getInstance();
    return AppLocalePreset.fromStorageValue(
      preferences.getString(_localePresetKey),
    );
  }

  Future<void> saveTextScalePreset(AppTextScalePreset preset) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_textScalePresetKey, preset.storageValue);
    if (_textScalePreset == preset) {
      return;
    }
    _textScalePreset = preset;
    notifyListeners();
  }

  Future<void> saveThemePreset(AppThemePreset preset) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_themePresetKey, preset.storageValue);
    if (_themePreset == preset) {
      return;
    }
    _themePreset = preset;
    notifyListeners();
  }

  Future<void> saveLocalePreset(AppLocalePreset preset) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_localePresetKey, preset.storageValue);
    if (_localePreset == preset) {
      return;
    }
    _localePreset = preset;
    AppText.setLocalePreset(preset);
    notifyListeners();
  }
}
