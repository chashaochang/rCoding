import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/controllers/session_list_controller.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_page.dart';

void main() {
  test('controller 首批并行加载活动和隐藏会话并保留服务端摘要', () async {
    final calls = <SessionVisibility>[];
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) async {
        calls.add(visibility);
        final items = visibility == SessionVisibility.active
            ? [_session('active')]
            : [_session('hidden', hidden: true)];
        return _page(
          items,
          totalCount: visibility == SessionVisibility.active ? 8 : 3,
        );
      },
    );

    final result = await controller.loadInitial();

    expect(result.applied, isTrue);
    expect(result.successCount, 2);
    expect(calls.toSet(), SessionVisibility.values.toSet());
    expect(controller.items.map((session) => session.id), ['active', 'hidden']);
    expect(controller.activeSummary?.totalCount, 8);
  });

  test('controller 继续加载按 id 去重并在失败后保留 cursor 重试', () async {
    var activeCalls = 0;
    final controller = SessionListController(
      pageSize: 2,
      loadPage: ({required visibility, required limit, cursor}) async {
        if (visibility == SessionVisibility.hidden) {
          return _page(const []);
        }
        activeCalls += 1;
        if (activeCalls == 1) {
          return _page(
            [_session('a'), _session('b')],
            nextCursor: 'next',
            hasMore: true,
          );
        }
        if (activeCalls == 2) {
          throw Exception('temporary');
        }
        expect(cursor, 'next');
        return _page([_session('b'), _session('c')]);
      },
    );

    await controller.loadInitial();
    expect(await controller.loadMore(SessionVisibility.active), isFalse);
    expect(controller.activeLoadMoreError, isNotNull);
    expect(await controller.loadMore(SessionVisibility.active), isTrue);
    expect(controller.activeItems.map((session) => session.id), [
      'a',
      'b',
      'c',
    ]);
    expect(controller.activeHasMore, isFalse);
  });

  test('controller reset 后丢弃旧空间的延迟响应', () async {
    final oldActive = Completer<SessionPage>();
    final oldHidden = Completer<SessionPage>();
    var useNewSpace = false;
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) {
        if (useNewSpace) {
          return Future.value(
            _page([
              _session(
                visibility == SessionVisibility.active
                    ? 'new-active'
                    : 'new-hidden',
                hidden: visibility == SessionVisibility.hidden,
              ),
            ]),
          );
        }
        return visibility == SessionVisibility.active
            ? oldActive.future
            : oldHidden.future;
      },
    );

    final oldLoad = controller.loadInitial();
    controller.reset();
    useNewSpace = true;
    final newLoad = await controller.loadInitial();
    oldActive.complete(_page([_session('old-active')]));
    oldHidden.complete(_page([_session('old-hidden', hidden: true)]));
    final oldResult = await oldLoad;

    expect(newLoad.applied, isTrue);
    expect(oldResult.applied, isFalse);
    expect(controller.items.map((session) => session.id), [
      'new-active',
      'new-hidden',
    ]);
  });

  test('controller 首批失败后的分页重试会替换缓存种子', () async {
    var activeCalls = 0;
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) async {
        if (visibility == SessionVisibility.hidden) return _page(const []);
        activeCalls += 1;
        if (activeCalls == 1) throw Exception('offline');
        expect(cursor, isNull);
        return _page([_session('fresh')]);
      },
    );
    controller.seed([_session('stale')]);

    final initial = await controller.loadInitial();
    expect(initial.error, isNotNull);
    expect(controller.activeItems.single.id, 'stale');
    expect(await controller.loadMore(SessionVisibility.active), isTrue);
    expect(controller.activeItems.single.id, 'fresh');
  });

  test('controller 首批加载期间拒绝底部触发器重复请求第一页', () async {
    final active = Completer<SessionPage>();
    final hidden = Completer<SessionPage>();
    var calls = 0;
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) {
        calls += 1;
        return visibility == SessionVisibility.active
            ? active.future
            : hidden.future;
      },
    );

    final initial = controller.loadInitial();
    expect(await controller.loadMore(SessionVisibility.active), isFalse);
    expect(calls, 2);
    active.complete(_page([_session('active')]));
    hidden.complete(_page(const []));
    await initial;
  });

  test('controller 首批旧响应不能覆盖加载期间收到的实时终态', () async {
    final active = Completer<SessionPage>();
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) {
        if (visibility == SessionVisibility.hidden) {
          return Future.value(_page(const []));
        }
        return active.future;
      },
    );

    final initial = controller.loadInitial();
    controller.upsert(
      _session(
        'session-a',
        status: 'completed',
        updatedAt: '2026-09-27T01:00:02.000Z',
      ),
    );
    active.complete(
      _page([
        _session(
          'session-a',
          status: 'running',
          updatedAt: '2026-09-27T01:00:01.000Z',
          activeTurnId: 'turn-old',
        ),
      ]),
    );

    await initial;

    expect(controller.activeItems.single.status, 'completed');
    expect(controller.activeItems.single.activeTurnId, isNull);
  });

  test('controller 翻页旧响应不能覆盖当前实时终态', () async {
    var activeCalls = 0;
    final controller = SessionListController(
      pageSize: 1,
      loadPage: ({required visibility, required limit, cursor}) async {
        if (visibility == SessionVisibility.hidden) return _page(const []);
        activeCalls += 1;
        if (activeCalls == 1) {
          return _page(
            [
              _session(
                'session-a',
                status: 'completed',
                updatedAt: '2026-09-27T01:00:02.000Z',
              ),
            ],
            nextCursor: 'next',
            hasMore: true,
          );
        }
        return _page([
          _session(
            'session-a',
            status: 'running',
            updatedAt: '2026-09-27T01:00:01.000Z',
            activeTurnId: 'turn-old',
          ),
        ]);
      },
    );

    await controller.loadInitial();
    await controller.loadMore(SessionVisibility.active);

    expect(controller.activeItems.single.status, 'completed');
    expect(controller.activeItems.single.activeTurnId, isNull);
  });

  test('controller 翻页保留实时事件已经修正的完整摘要', () async {
    var activeCalls = 0;
    final controller = SessionListController(
      pageSize: 1,
      loadPage: ({required visibility, required limit, cursor}) async {
        if (visibility == SessionVisibility.hidden) return _page(const []);
        activeCalls += 1;
        if (activeCalls == 1) {
          return _page(
            [_session('a')],
            nextCursor: 'next',
            hasMore: true,
            totalCount: 1,
          );
        }
        return _page([_session('b')], totalCount: 1);
      },
    );

    await controller.loadInitial();
    controller.upsert(_session('live', status: 'running'));
    await controller.loadMore(SessionVisibility.active);

    expect(controller.activeSummary?.totalCount, 2);
    expect(controller.activeSummary?.runningCount, 1);
  });

  test('controller 刷新第一页保留已加载后续分页', () async {
    var activeCalls = 0;
    final controller = SessionListController(
      pageSize: 2,
      loadPage: ({required visibility, required limit, cursor}) async {
        if (visibility == SessionVisibility.hidden) return _page(const []);
        activeCalls += 1;
        return switch (activeCalls) {
          1 => _page(
            [_session('a', updatedAt: '2026-08-26T08:00:00.000Z')],
            nextCursor: 'page-2',
            hasMore: true,
            totalCount: 3,
          ),
          2 => _page([
            _session('b', updatedAt: '2026-08-26T09:00:00.000Z'),
          ], totalCount: 3),
          _ => _page(
            [
              _session('a', updatedAt: '2026-08-26T10:00:00.000Z'),
              _session('c', updatedAt: '2026-08-26T10:30:00.000Z'),
            ],
            nextCursor: 'refreshed-page-2',
            hasMore: true,
            totalCount: 3,
          ),
        };
      },
    );

    await controller.loadInitial();
    await controller.loadMore(SessionVisibility.active);
    expect(controller.activeItems.map((session) => session.id).toSet(), {
      'a',
      'b',
    });

    await controller.loadInitial();

    expect(controller.activeItems.map((session) => session.id).toSet(), {
      'a',
      'b',
      'c',
    });
    expect(
      controller.activeItems.map((session) => session.id).toSet().length,
      controller.activeItems.length,
    );
    expect(
      controller.activeItems
          .singleWhere((session) => session.id == 'a')
          .lastUpdatedAt,
      '2026-08-26T10:00:00.000Z',
    );
    expect(controller.activeHasMore, isTrue);
    expect(controller.activeSummary?.totalCount, 3);
  });

  test('controller 刷新得到完整第一页时删除服务端已不存在的旧项', () async {
    var activeCalls = 0;
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) async {
        if (visibility == SessionVisibility.hidden) return _page(const []);
        activeCalls += 1;
        if (activeCalls == 1) {
          return _page([_session('keep'), _session('stale')]);
        }
        return _page([_session('keep', updatedAt: '2026-09-28T08:00:00.000Z')]);
      },
    );

    await controller.loadInitial();
    expect(controller.activeItems.map((session) => session.id), [
      'keep',
      'stale',
    ]);

    await controller.loadInitial();

    expect(controller.activeItems.map((session) => session.id), ['keep']);
    expect(controller.activeHasMore, isFalse);
  });

  test('controller 分区刷新会把同一会话从旧分区移除', () async {
    var round = 0;
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) async {
        if (visibility == SessionVisibility.active) {
          round += 1;
          return _page(
            [
              _session(
                'moving',
                updatedAt: round == 1
                    ? '2026-09-28T08:00:00.000Z'
                    : '2026-09-28T08:00:01.000Z',
              ),
            ],
            nextCursor: 'more',
            hasMore: true,
          );
        }
        if (round == 1) return _page(const []);
        return _page([
          _session(
            'moving',
            hidden: true,
            updatedAt: '2026-09-28T08:00:02.000Z',
          ),
        ]);
      },
    );

    await controller.loadInitial();
    await controller.loadInitial();

    expect(controller.activeItems, isEmpty);
    expect(controller.hiddenItems.map((session) => session.id), ['moving']);
    expect(
      controller.items.where((session) => session.id == 'moving'),
      hasLength(1),
    );
  });

  test('controller 实时更新在活动和隐藏分页之间移动并稳定排序', () {
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) async =>
          _page(const []),
    );
    controller.seed([
      _session('history', updatedAt: '2026-08-26T12:00:00.000Z'),
      _session(
        'running',
        status: 'running',
        updatedAt: '2026-08-26T08:00:00.000Z',
      ),
    ]);
    controller.upsert(
      _session('history', hidden: true, updatedAt: '2026-08-26T12:00:00.000Z'),
    );

    expect(controller.activeItems.map((session) => session.id), ['running']);
    expect(controller.hiddenItems.map((session) => session.id), ['history']);
  });

  test('controller 合并 1000 个会话时保持唯一 id 和有界页长状态', () async {
    final sessions = List.generate(1000, (index) => _session('session-$index'));
    final controller = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) async {
        if (visibility == SessionVisibility.hidden) return _page(const []);
        final offset = cursor == null ? 0 : int.parse(cursor);
        final end = (offset + limit).clamp(0, sessions.length);
        return _page(
          sessions.sublist(offset, end),
          nextCursor: end < sessions.length ? '$end' : null,
          hasMore: end < sessions.length,
          totalCount: sessions.length,
        );
      },
    );

    final stopwatch = Stopwatch()..start();
    await controller.loadInitial();
    while (controller.activeHasMore) {
      await controller.loadMore(SessionVisibility.active);
    }
    stopwatch.stop();

    expect(controller.activeItems, hasLength(1000));
    expect(
      controller.activeItems.map((item) => item.id).toSet(),
      hasLength(1000),
    );
    expect(stopwatch.elapsed, lessThan(const Duration(seconds: 2)));
    debugPrint(
      '[performance] session controller merged 1000 items in '
      '${stopwatch.elapsedMicroseconds / 1000}ms',
    );
  });
}

SessionPage _page(
  List<RemoteSessionModel> items, {
  String? nextCursor,
  bool hasMore = false,
  int? totalCount,
}) {
  return SessionPage(
    items: items,
    nextCursor: nextCursor,
    hasMore: hasMore,
    summary: SessionPageSummary(
      totalCount: totalCount ?? items.length,
      waitingApprovalCount: 0,
      runningCount: 0,
      resumableCount: 0,
      historyOnlyCount: totalCount ?? items.length,
    ),
  );
}

RemoteSessionModel _session(
  String id, {
  bool hidden = false,
  String status = 'completed',
  String updatedAt = '2026-08-26T08:00:00.000Z',
  String? activeTurnId,
}) {
  return RemoteSessionModel(
    id: id,
    provider: 'codex',
    title: id,
    workspacePath: '/data/project',
    status: status,
    command: 'codex',
    args: const [],
    prompt: id,
    createdAt: updatedAt,
    lastUpdatedAt: updatedAt,
    activeTurnId: activeTurnId,
    hiddenAt: hidden ? '2026-08-26T09:00:00.000Z' : null,
  );
}
