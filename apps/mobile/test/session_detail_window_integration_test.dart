import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('SessionDetail 只通过单一 Store 修改会话数据', () {
    final source = File(
      'lib/screens/session_detail_screen.dart',
    ).readAsStringSync();

    expect(source, contains('SessionConversationStore'));
    expect(source, contains('commitRemoteBatch('));
    expect(source, contains('prependOlderBatch('));
    expect(source, contains('applyLiveBatch('));
    expect(source, isNot(contains('List<GatewayEvent> _events =')));
    expect(source, isNot(contains('List<ChatMessageModel> _messages =')));
    expect(source, isNot(contains('AgentTimelinePage _latestTimelinePage =')));
    expect(source, isNot(contains('AgentTimelinePage _visibleTimelinePage =')));
    expect(source, isNot(contains('bool _userBrowsingHistory =')));
    expect(source, isNot(contains('bool _eventWindowAtLatest =')));
    expect(source, isNot(contains('SessionConversationWindowMode')));
    expect(source, isNot(contains('_returnToLatest')));
    expect(source, isNot(contains('_events = appendSessionEventWindow')));
    expect(source, isNot(contains('AgentTimelineWindow.mergeLivePage(')));
    expect(source, isNot(contains('AgentTimelineWindow.prependOlderPage(')));
    expect(source, isNot(contains('HistoryPrependScrollAnchor')));
    expect(source, isNot(contains('_historyPrependScrollAnchor')));
    expect(source, isNot(contains('_events = mergeOlderSessionEventWindow')));
  });
}
