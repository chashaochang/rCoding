import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('移动端业务源码不再使用底部 SnackBar', () {
    final violations = <String>[];
    final forbiddenPatterns = <String, RegExp>{
      'showSnackBar': RegExp(r'\bshowSnackBar\s*\('),
      'ScaffoldMessenger.of': RegExp(r'\bScaffoldMessenger\.of\s*\('),
      'SnackBar': RegExp(r'\bSnackBar\s*\('),
    };

    for (final entity in Directory('lib').listSync(recursive: true)) {
      if (entity is! File || !entity.path.endsWith('.dart')) {
        continue;
      }

      final normalizedPath = entity.path.replaceAll('\\', '/');
      if (normalizedPath.startsWith('lib/theme/')) {
        continue;
      }

      final source = entity.readAsStringSync();
      for (final entry in forbiddenPatterns.entries) {
        if (entry.value.hasMatch(source)) {
          violations.add('$normalizedPath: ${entry.key}');
        }
      }
    }

    expect(
      violations,
      isEmpty,
      reason: '移动端业务提示应统一使用 AppToast：\n${violations.join('\n')}',
    );
  });
}
