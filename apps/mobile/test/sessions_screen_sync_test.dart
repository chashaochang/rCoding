import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('新建草稿输入默认单行且保留原造型和八行扩展', () {
    final source = File('lib/screens/sessions_screen.dart').readAsStringSync();
    final composer = source
        .split('controller: _promptController,')
        .last
        .split('child: FilledButton(')
        .first;
    expect(composer, contains('minLines: 1,'));
    expect(composer, contains('maxLines: elevated ? (compact ? 2 : 3) : 8,'));
    expect(composer, contains('textInputAction: TextInputAction.newline,'));
    expect(composer, contains('hintMaxLines: 1,'));
    expect(composer, contains('compact ? 10 : 12,'));
    expect(composer, contains('height: compact ? 42 : 52,'));
    expect(source, contains('SessionCreationPane('));
  });

  test('SessionsScreen 统一调度初连重连刷新并接收详情状态回传', () {
    final screenSource = File(
      'lib/screens/sessions_screen.dart',
    ).readAsStringSync();
    final paneSource = File(
      'lib/widgets/session_conversation_pane.dart',
    ).readAsStringSync();

    expect(
      screenSource,
      contains('_sessionRefreshScheduler.schedule(_loadSessionsInternal)'),
    );
    expect(
      screenSource,
      contains('_gatewaySocket.connectionState.listen((online)'),
    );
    expect(screenSource, contains('if (online && !wasConnected)'));
    expect(screenSource, contains('onSessionChanged: _upsertSession'));
    expect(paneSource, contains('onSessionChanged: onSessionChanged'));
  });
}
