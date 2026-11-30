import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('会话 Screen 与 Viewport 不得直接写滚动位置', () {
    final screenSource = File(
      'lib/screens/session_detail_screen.dart',
    ).readAsStringSync();
    final viewportSource = File(
      'lib/widgets/session_detail/session_conversation_viewport.dart',
    ).readAsStringSync();

    for (final source in [screenSource, viewportSource]) {
      expect(source, isNot(contains('.jumpTo(')));
      expect(source, isNot(contains('.animateTo(')));
      expect(source, isNot(contains('Scrollable.ensureVisible')));
    }
    expect(screenSource, isNot(contains('SessionAutoFollowController')));
    expect(screenSource, isNot(contains('_autoScrollRequestId')));
    expect(
      screenSource,
      isNot(contains('_historyScrollInteractionGeneration')),
    );
  });
}
