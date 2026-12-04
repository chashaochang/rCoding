// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get appTitle => 'rCoding';

  @override
  String get localePresetSystem => 'Follow system';

  @override
  String get localePresetSystemDescription =>
      'Use your device language automatically and fall back to Chinese when unsupported.';

  @override
  String get localePresetChinese => 'Chinese';

  @override
  String get localePresetChineseDescription =>
      'Always use the Simplified Chinese interface.';

  @override
  String get localePresetEnglish => 'English';

  @override
  String get localePresetEnglishDescription =>
      'Always use the English interface.';
}
