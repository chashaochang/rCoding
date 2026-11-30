import 'package:flutter/widgets.dart';

enum AppLocalePreset {
  system('system'),
  zh('zh'),
  en('en');

  const AppLocalePreset(this.storageValue);

  final String storageValue;

  Locale? get locale {
    return switch (this) {
      AppLocalePreset.system => null,
      AppLocalePreset.zh => const Locale('zh', 'CN'),
      AppLocalePreset.en => const Locale('en', 'US'),
    };
  }

  static AppLocalePreset fromStorageValue(String? value) {
    for (final preset in values) {
      if (preset.storageValue == value) {
        return preset;
      }
    }
    return AppLocalePreset.system;
  }
}
