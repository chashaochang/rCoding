import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_message_search_hit.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_inline_message_search.dart';

void main() {
  testWidgets('输入后定位首条并支持上下循环切换', (tester) async {
    final selected = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          appBar: AppBar(
            title: SessionInlineMessageSearch(
              hasMoreOlder: false,
              search: (_) async => const [
                SessionMessageSearchHit(
                  eventKey: 'event-1',
                  timestamp: '2026-07-28T10:20:00Z',
                  kind: 'assistant',
                  text: '第一条结果',
                ),
                SessionMessageSearchHit(
                  eventKey: 'event-2',
                  timestamp: '2026-07-28T10:21:00Z',
                  kind: 'user',
                  text: '第二条结果',
                ),
              ],
              syncOlder: () async => false,
              onSelected: (hit) async => selected.add(hit.eventKey),
              onClose: () {},
            ),
          ),
        ),
      ),
    );

    await tester.enterText(find.byType(TextField), '结果');
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();

    expect(find.text('1/2'), findsOneWidget);
    expect(selected, ['event-1']);

    await tester.tap(find.byIcon(Icons.keyboard_arrow_down_rounded));
    await tester.pump();
    expect(find.text('2/2'), findsOneWidget);
    expect(selected.last, 'event-2');

    await tester.tap(find.byIcon(Icons.keyboard_arrow_up_rounded));
    await tester.pump();
    expect(find.text('1/2'), findsOneWidget);
    expect(selected.last, 'event-1');
  });

  testWidgets('快速输入时忽略已过期结果', (tester) async {
    final first = Completer<List<SessionMessageSearchHit>>();
    final second = Completer<List<SessionMessageSearchHit>>();
    final selected = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          appBar: AppBar(
            title: SessionInlineMessageSearch(
              hasMoreOlder: false,
              search: (query) => query == '旧' ? first.future : second.future,
              syncOlder: () async => false,
              onSelected: (hit) async => selected.add(hit.eventKey),
              onClose: () {},
            ),
          ),
        ),
      ),
    );

    await tester.enterText(find.byType(TextField), '旧');
    await tester.pump(const Duration(milliseconds: 300));
    await tester.enterText(find.byType(TextField), '新');
    await tester.pump(const Duration(milliseconds: 300));
    second.complete(const [
      SessionMessageSearchHit(
        eventKey: 'new-event',
        timestamp: '2026-07-28T10:21:00Z',
        kind: 'assistant',
        text: '新的结果',
      ),
    ]);
    await tester.pump();
    first.complete(const [
      SessionMessageSearchHit(
        eventKey: 'old-event',
        timestamp: '2026-07-28T10:20:00Z',
        kind: 'assistant',
        text: '过期结果',
      ),
    ]);
    await tester.pump();

    expect(find.text('1/1'), findsOneWidget);
    expect(selected, ['new-event']);
  });

  testWidgets('同步更早记录后重新搜索并可关闭', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var searchCount = 0;
    var syncCount = 0;
    var closed = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          appBar: AppBar(
            title: SessionInlineMessageSearch(
              hasMoreOlder: true,
              search: (_) async {
                searchCount += 1;
                return const [];
              },
              syncOlder: () async {
                syncCount += 1;
                return false;
              },
              onSelected: (_) async {},
              onClose: () => closed = true,
            ),
          ),
        ),
      ),
    );

    await tester.enterText(find.byType(TextField), '更早');
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();
    await tester.tap(find.byIcon(Icons.history_rounded));
    await tester.pump();
    await tester.pump();

    expect(syncCount, 1);
    expect(searchCount, 2);
    expect(find.byIcon(Icons.history_rounded), findsNothing);

    await tester.tap(find.byIcon(Icons.close_rounded));
    expect(closed, isTrue);
    expect(tester.takeException(), isNull);
  });
}
