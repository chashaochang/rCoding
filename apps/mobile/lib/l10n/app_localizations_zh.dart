// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Chinese (`zh`).
class AppLocalizationsZh extends AppLocalizations {
  AppLocalizationsZh([String locale = 'zh']) : super(locale);

  @override
  String get appTitle => 'rCoding';

  @override
  String get localePresetSystem => '跟随系统';

  @override
  String get localePresetSystemDescription => '自动使用手机系统语言，暂不支持时回退中文。';

  @override
  String get localePresetChinese => '中文';

  @override
  String get localePresetChineseDescription => '固定使用简体中文界面。';

  @override
  String get localePresetEnglish => 'English';

  @override
  String get localePresetEnglishDescription => 'Use the English interface.';
}
