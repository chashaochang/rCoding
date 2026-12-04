import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';

void main() {
  test('移动端翻译入口中的中文固定文案都有英文映射', () {
    const roots = <String>[
      'lib/screens',
      'lib/widgets',
      'lib/services',
      'lib/models',
      'lib/utils',
    ];
    final callPattern = RegExp(
      // 任意 BuildContext 变量名（context / sheetContext / dialogContext 等）调用 tr 都要覆盖。
      r'''(?:\b\w*[Cc]ontext\.(?:tr|trCompact)|AppText\.(?:current|currentCompact))\(\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")\s*\)''',
      dotAll: true,
    );
    final fallbackPattern = RegExp(
      r'''_friendlyErrorMessage\(\s*[^,]+,\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")\s*\)''',
      dotAll: true,
    );
    final chinesePattern = RegExp(r'[\u3400-\u9fff]');
    final missing = <String>[];

    for (final root in roots) {
      for (final entity in Directory(root).listSync(recursive: true)) {
        if (entity is! File || !entity.path.endsWith('.dart')) {
          continue;
        }
        final source = entity.readAsStringSync();
        for (final pattern in <RegExp>[callPattern, fallbackPattern]) {
          for (final match in pattern.allMatches(source)) {
            final key = (match.group(1) ?? match.group(2)!).replaceAll(
              r'\n',
              '\n',
            );
            if (!chinesePattern.hasMatch(key)) {
              continue;
            }
            final translated = AppText.translate(key, const Locale('en'));
            if (translated == key) {
              missing.add('${entity.path}: $key');
            }
          }
        }
      }
    }

    expect(missing, isEmpty, reason: '缺少英文映射：\n${missing.join('\n')}');
  });

  test('移动端用户可见固定文案不能绕过国际化入口', () {
    const roots = <String>['lib/screens', 'lib/widgets'];
    final directTextPattern = RegExp(
      r'''\b(?:const\s+)?Text\(\s*(?:'([^'\n]*)'|"([^"\n]*)")''',
    );
    final directPropertyPattern = RegExp(
      r'''\b(?:message|label|hintText|labelText|semanticsLabel)\s*:\s*(?:'([^'\n]*)'|"([^"\n]*)")''',
    );
    final visiblePattern = RegExp(r'[A-Za-z\u3400-\u9fff]');
    const allowed = <String>{
      'API Key',
      'Base URL',
      'http',
      'https',
      'Gateway',
      'rCoding',
      'Skill',
      'Codex',
      'Claude Code',
      'Agent',
    };
    final missing = <String>[];

    for (final root in roots) {
      for (final entity in Directory(root).listSync(recursive: true)) {
        if (entity is! File || !entity.path.endsWith('.dart')) continue;
        final source = entity.readAsStringSync();
        for (final pattern in <RegExp>[
          directTextPattern,
          directPropertyPattern,
        ]) {
          for (final match in pattern.allMatches(source)) {
            final value = match.group(1) ?? match.group(2) ?? '';
            if (!visiblePattern.hasMatch(value) ||
                allowed.contains(value) ||
                value.startsWith(r'$') ||
                value.startsWith(r'+${') ||
                value.startsWith(r'-${') ||
                value.startsWith('threadId:') ||
                value.contains('://') ||
                value.contains('192.168.') ||
                value.startsWith('code.rcodex.org') ||
                value.contains('context.tr(') ||
                value.contains('AppText.')) {
              continue;
            }
            final line =
                '\n'.allMatches(source.substring(0, match.start)).length + 1;
            missing.add('${entity.path}:$line: $value');
          }
        }
      }
    }

    expect(missing, isEmpty, reason: '发现未国际化的用户可见固定文案：\n${missing.join('\n')}');
  });

  test('移动端顶部导入会话入口提供英文显示', () {
    expect(
      AppText.translate('导入已有会话', const Locale('en')),
      'Import existing session',
    );
    final source = File('lib/widgets/session_drawer_action_bar.dart').readAsStringSync();
    expect(source, contains("context.tr('导入已有会话')"));
  });

  test('隐藏任务管理动态数量文案提供完整英文输出', () {
    AppText.setLocalePreset(AppLocalePreset.en);
    addTearDown(() {
      AppText.setLocalePreset(AppLocalePreset.system);
      AppText.setResolvedLocale(const Locale('zh'));
    });

    expect(AppText.hiddenSelectedCount(2), '2 selected');
    expect(AppText.hiddenDeleteCount(2), 'Delete 2');
    expect(AppText.hiddenDeletedCount(1), '1 hidden task deleted');
    expect(AppText.hiddenDeletedCount(2), '2 hidden tasks deleted');
    expect(AppText.hiddenDeleteFailedCount(2), '2 tasks could not be deleted');
    expect(
      AppText.hiddenDeleteConfirmMessage(2),
      'Permanently delete 2 selected tasks and all related history? This cannot be undone.',
    );
  });

  test('账号额度与插件确认动态句式提供完整中英文输出', () {
    addTearDown(() {
      AppText.setLocalePreset(AppLocalePreset.system);
      AppText.setResolvedLocale(const Locale('zh'));
    });

    AppText.setLocalePreset(AppLocalePreset.zh);
    expect(
      AppText.confirmPluginUninstall('Official Plugin'),
      '确认卸载 Official Plugin？',
    );
    expect(AppText.accountQuotaWindowWeeks(1), '周额度');
    expect(AppText.accountQuotaWindowWeeks(2), '2 周额度');
    expect(AppText.accountQuotaWindowDays(1), '1 天额度');
    expect(AppText.accountQuotaWindowHours(5), '5 小时额度');
    expect(AppText.accountQuotaWindowMinutes(30), '30 分钟额度');
    expect(AppText.accountResetInDays(2), '2 天后');
    expect(AppText.accountResetInHours(5), '5 小时后');
    expect(AppText.accountResetInMinutes(30), '30 分钟后');
    expect(AppText.accountUsageDays(1), '1 天');

    AppText.setLocalePreset(AppLocalePreset.en);
    expect(
      AppText.confirmPluginUninstall('Official Plugin'),
      'Uninstall Official Plugin?',
    );
    expect(AppText.accountQuotaWindowWeeks(1), 'Weekly limit');
    expect(AppText.accountQuotaWindowWeeks(2), '2-week limit');
    expect(AppText.accountQuotaWindowDays(1), '1-day limit');
    expect(AppText.accountQuotaWindowDays(2), '2-day limit');
    expect(AppText.accountQuotaWindowHours(1), '1-hour limit');
    expect(AppText.accountQuotaWindowMinutes(30), '30-minute limit');
    expect(AppText.accountResetInDays(1), 'in 1 day');
    expect(AppText.accountResetInDays(2), 'in 2 days');
    expect(AppText.accountResetInHours(1), 'in 1 hour');
    expect(AppText.accountResetInMinutes(2), 'in 2 minutes');
    expect(AppText.accountUsageDays(1), '1 day');
    expect(AppText.accountUsageDays(2), '2 days');
  });

  test('动态句式调用方不再分段拼接翻译', () {
    final extensionSource = File(
      'lib/screens/codex_extensions_screen.dart',
    ).readAsStringSync();
    final accountSource = File(
      'lib/screens/codex_account_usage_screen.dart',
    ).readAsStringSync();

    expect(
      extensionSource,
      contains('AppText.confirmPluginUninstall(plugin.displayName)'),
    );
    expect(extensionSource, isNot(contains("context.tr('确认卸载')")));
    expect(accountSource, contains('AppText.accountQuotaWindowWeeks(weeks)'));
    expect(accountSource, contains('AppText.accountResetInDays'));
    expect(accountSource, contains('AppText.accountUsageDays'));
    for (final fragment in const [
      "context.tr('周额度')",
      "context.tr('天额度')",
      "context.tr('小时额度')",
      "context.tr('分钟额度')",
      "context.tr('天后')",
      "context.tr('小时后')",
      "context.tr('分钟后')",
    ]) {
      expect(accountSource, isNot(contains(fragment)));
    }
  });
}
