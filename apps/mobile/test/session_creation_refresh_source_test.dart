import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('新建表单使用局部通知，去掉首帧焦点和自动键盘动画', () {
    final source = File('lib/screens/sessions_screen.dart').readAsStringSync();
    final open = source.substring(
      source.indexOf('Future<void> _openCreateSessionDraftForWorkspace'),
      source.indexOf('Future<void> _showNamespaceQuickSwitch'),
    );
    final composer = source.substring(
      source.indexOf('Widget _buildInlineComposer('),
      source.indexOf('Widget _buildErrorCard('),
    );
    expect(
      source.contains('void _updateCreateSessionState(VoidCallback change)'),
      isTrue,
    );
    expect(source.contains('_sessionCreateDraftRevision.value += 1'), isTrue);
    expect(open, contains('SessionCreationPane('));
    expect(open, isNot(contains('showAppModalBottomSheet')));
    expect(open, contains('_sessionProviderSelectionReady = false'));
    expect(open, isNot(contains('addPostFrameCallback')));
    expect(open, isNot(contains('AnimatedPadding')));
    expect(composer, isNot(contains('autofocus: !elevated')));
    final providerCallbacks = composer.substring(
      composer.indexOf('SessionProviderSelector('),
      composer.indexOf('SessionAgentPresetSelector('),
    );
    expect(providerCallbacks, isNot(contains('refreshComposer();')));
  });
}
