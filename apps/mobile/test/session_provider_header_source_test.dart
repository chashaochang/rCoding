import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('App 会话正文不再展示或传递 Provider 标识', () {
    final sessionDetailScreen = File(
      'lib/screens/session_detail_screen.dart',
    ).readAsStringSync();
    final scaffold = File(
      'lib/widgets/session_detail/session_detail_scaffold.dart',
    ).readAsStringSync();
    final conversationViewport = File(
      'lib/widgets/session_detail/session_conversation_viewport.dart',
    ).readAsStringSync();
    final thinkingProcess = File(
      'lib/widgets/session_detail/session_thinking_process.dart',
    ).readAsStringSync();
    final conversationSource =
        '$scaffold\n$conversationViewport\n$thinkingProcess';

    expect(conversationViewport, isNot(contains('_StandaloneProviderHeader')));
    expect(thinkingProcess, isNot(contains('_ProviderHeader')));
    expect(conversationSource, isNot(contains('providerKey')));
    expect(conversationSource, isNot(contains('providerName')));
    expect(
      conversationSource,
      isNot(contains("import '../provider_icon.dart';")),
    );
    expect(
      sessionDetailScreen,
      isNot(contains('ProviderIcon.resolveProviderKey')),
    );
  });
}
