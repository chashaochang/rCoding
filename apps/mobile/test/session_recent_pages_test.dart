import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_recent_pages.dart';

void main() {
  test('增量游标回退一毫秒保留同时间补漏窗口', () {
    expect(
      sessionIncrementalAfter('2026-11-17T00:00:00.000Z'),
      '2026-11-16T23:59:59.999Z',
    );
    expect(sessionIncrementalAfter('invalid'), isNull);
    expect(sessionIncrementalAfter(null), isNull);
  });
  test('最近读取最多两页，不因 hasMore 启动第三页', () async {
    final boundaries = <String?>[];
    final pages = await readSessionRecentPages(
      loadPage: (limit, before) async {
        expect(limit, 400);
        boundaries.add(before);
        return SessionEventPage(
          events: const [],
          hasMore: true,
          nextBefore: boundaries.length == 1
              ? '2026-09-30T10:00:00Z'
              : '2026-09-30T09:00:00Z',
        );
      },
    ).toList();
    expect(pages, hasLength(2));
    expect(boundaries, [null, '2026-09-30T10:00:00Z']);
  });

  test('第一页立即交付，不等待第二页网络响应', () async {
    final second = Completer<SessionEventPage>();
    var requests = 0;
    final iterator = StreamIterator(
      readSessionRecentPages(
        loadPage: (_, before) async {
          requests += 1;
          if (before != null) return second.future;
          return const SessionEventPage(
            events: [],
            hasMore: true,
            nextBefore: '2026-09-30T10:00:00Z',
          );
        },
      ),
    );
    expect(await iterator.moveNext(), isTrue);
    expect(requests, 1);
    final next = iterator.moveNext();
    await Future<void>.delayed(Duration.zero);
    expect(requests, 2);
    second.complete(
      const SessionEventPage(events: [], hasMore: false, nextBefore: null),
    );
    expect(await next, isTrue);
    expect(await iterator.moveNext(), isFalse);
    await iterator.cancel();
  });

  test('第二页失败不撤回已经交付的第一页', () async {
    var delivered = 0;
    await expectLater(() async {
      await for (final _ in readSessionRecentPages(
        loadPage: (_, before) async {
          if (before != null) throw StateError('第二页网络错误');
          return const SessionEventPage(
            events: [],
            hasMore: true,
            nextBefore: '2026-09-30T10:00:00Z',
          );
        },
      )) {
        delivered += 1;
      }
    }(), throwsStateError);
    expect(delivered, 1);
  });

  test('没有有效游标时不猜测边界或遍历历史', () async {
    for (final cursor in <String?>[null, '', 'invalid']) {
      var requests = 0;
      final pages = await readSessionRecentPages(
        loadPage: (_, _) async {
          requests += 1;
          return SessionEventPage(
            events: const [],
            hasMore: true,
            nextBefore: cursor,
          );
        },
      ).toList();
      expect(requests, 1);
      expect(pages, hasLength(1));
      expect(pages.single.hasMore, isFalse);
      expect(pages.single.nextBefore, isNull);
    }
  });

  test('第二页游标重复或回退时保留内容但不留下可重复加载的边界', () async {
    for (final cursor in ['2026-09-30T10:00:00Z', '2026-09-30T11:00:00Z']) {
      var requests = 0;
      final pages = await readSessionRecentPages(
        loadPage: (_, _) async {
          requests += 1;
          return SessionEventPage(
            events: const [],
            hasMore: true,
            nextBefore: requests == 1 ? '2026-09-30T10:00:00Z' : cursor,
          );
        },
      ).toList();
      expect(requests, 2);
      expect(pages.last.hasMore, isFalse);
      expect(pages.last.nextBefore, isNull);
    }
  });

  test('已到历史起点时只读一页', () async {
    var requests = 0;
    await readSessionRecentPages(
      loadPage: (_, _) async {
        requests += 1;
        return const SessionEventPage(
          events: [],
          hasMore: false,
          nextBefore: null,
        );
      },
    ).toList();
    expect(requests, 1);
  });
}
