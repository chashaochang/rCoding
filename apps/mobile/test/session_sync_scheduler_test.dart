import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_sync_scheduler.dart';

void main() {
  test('同步任务串行执行并把运行期间的请求合并为一次尾随任务', () async {
    final scheduler = SessionSyncScheduler();
    final firstRelease = Completer<void>();
    final executed = <SessionSyncRequest>[];
    var concurrent = 0;
    var maxConcurrent = 0;

    Future<void> execute(SessionSyncRequest request, int generation) async {
      executed.add(request);
      concurrent += 1;
      maxConcurrent = concurrent > maxConcurrent ? concurrent : maxConcurrent;
      if (executed.length == 1) {
        await firstRelease.future;
      }
      concurrent -= 1;
    }

    final first = scheduler.schedule(
      const SessionSyncRequest(session: true, events: true, initial: true),
      execute,
    );
    await Future<void>.delayed(Duration.zero);

    final second = scheduler.schedule(
      const SessionSyncRequest(timeline: true, olderHistory: true),
      execute,
    );
    final third = scheduler.schedule(
      const SessionSyncRequest(
        approvals: true,
        inputRequests: true,
        followLatest: true,
      ),
      execute,
    );

    expect(executed, hasLength(1));
    firstRelease.complete();
    await Future.wait([first, second, third]);

    expect(maxConcurrent, 1);
    expect(executed, hasLength(2));
    expect(executed[1].timeline, isTrue);
    expect(executed[1].approvals, isTrue);
    expect(executed[1].inputRequests, isTrue);
    expect(executed[1].followLatest, isTrue);
    expect(executed[1].events, isFalse);
    expect(executed[1].olderHistory, isTrue);
  });

  test('invalidate 会丢弃运行任务之后尚未开始的尾随请求', () async {
    final scheduler = SessionSyncScheduler();
    final firstRelease = Completer<void>();
    final executed = <SessionSyncRequest>[];

    Future<void> execute(SessionSyncRequest request, int generation) async {
      executed.add(request);
      if (executed.length == 1) {
        await firstRelease.future;
      }
    }

    final first = scheduler.schedule(
      const SessionSyncRequest(events: true),
      execute,
    );
    await Future<void>.delayed(Duration.zero);
    scheduler.schedule(const SessionSyncRequest(timeline: true), execute);
    scheduler.invalidate();
    firstRelease.complete();
    await first;

    expect(executed, hasLength(1));
    expect(scheduler.hasPendingWork, isFalse);
  });

  test('请求合并保留初始化和全部模块语义', () {
    const left = SessionSyncRequest(
      session: true,
      approvals: true,
      initial: true,
    );
    const right = SessionSyncRequest(
      inputRequests: true,
      scheduleDrafts: true,
      events: true,
      timeline: true,
      followLatest: true,
      showFeedback: true,
      showFailureFeedback: true,
      olderHistory: true,
    );

    final merged = left.merge(right);

    expect(merged.session, isTrue);
    expect(merged.approvals, isTrue);
    expect(merged.inputRequests, isTrue);
    expect(merged.scheduleDrafts, isTrue);
    expect(merged.events, isTrue);
    expect(merged.timeline, isTrue);
    expect(merged.initial, isTrue);
    expect(merged.followLatest, isTrue);
    expect(merged.showFeedback, isTrue);
    expect(merged.showFailureFeedback, isTrue);
    expect(merged.olderHistory, isTrue);
  });

  test('可见反馈贯穿尾随任务，不在批次之间进入 idle', () async {
    final scheduler = SessionSyncScheduler();
    addTearDown(scheduler.dispose);
    final release = Completer<void>();
    final observed = <SessionSyncFeedback>[];
    scheduler.feedback.addListener(
      () => observed.add(scheduler.feedback.value),
    );
    var runs = 0;
    Future<void> execute(SessionSyncRequest request, int generation) async {
      runs++;
      if (runs == 1) {
        await release.future;
        scheduler.schedule(const SessionSyncRequest(events: true), execute);
      }
      expect(scheduler.feedback.value, SessionSyncFeedback.loading);
      scheduler.recordMessageSyncResult(succeeded: true);
    }

    final done = scheduler.schedule(
      const SessionSyncRequest(events: true, showFeedback: true),
      execute,
    );
    expect(scheduler.feedback.value, SessionSyncFeedback.loading);
    release.complete();
    await done;
    expect(runs, 2);
    expect(observed, [SessionSyncFeedback.loading, SessionSyncFeedback.idle]);
  });

  test('静默同步确认积压后只监控失败，不提前展示加载', () async {
    final scheduler = SessionSyncScheduler();
    addTearDown(scheduler.dispose);
    var runs = 0;
    await scheduler.schedule(const SessionSyncRequest(events: true), (
      _,
      _,
    ) async {
      runs++;
      expect(scheduler.feedback.value, SessionSyncFeedback.idle);
      scheduler.monitorMessageSyncFailure();
      expect(scheduler.feedback.value, SessionSyncFeedback.idle);
      scheduler.recordMessageSyncResult(succeeded: false);
    });
    expect(runs, 1);
    expect(scheduler.hasPendingWork, isFalse);
    expect(scheduler.feedback.value, SessionSyncFeedback.failed);

    await scheduler.schedule(
      const SessionSyncRequest(events: true, showFeedback: true),
      (_, _) async {
        expect(scheduler.feedback.value, SessionSyncFeedback.loading);
        scheduler.recordMessageSyncResult(succeeded: true);
      },
    );
    expect(scheduler.feedback.value, SessionSyncFeedback.idle);
  });

  test('失败反馈请求在成功时全程静默，在失败时只展示重试态', () async {
    final scheduler = SessionSyncScheduler();
    addTearDown(scheduler.dispose);

    await scheduler.schedule(
      const SessionSyncRequest(events: true, showFailureFeedback: true),
      (_, _) async {
        expect(scheduler.feedback.value, SessionSyncFeedback.idle);
        scheduler.recordMessageSyncResult(succeeded: true);
      },
    );
    expect(scheduler.feedback.value, SessionSyncFeedback.idle);

    await scheduler.schedule(
      const SessionSyncRequest(events: true, showFailureFeedback: true),
      (_, _) async {
        expect(scheduler.feedback.value, SessionSyncFeedback.idle);
        scheduler.recordMessageSyncResult(succeeded: false);
      },
    );
    expect(scheduler.feedback.value, SessionSyncFeedback.failed);
  });

  test('普通静默对账失败不展示反馈，后续成功清除已展示的错误', () async {
    final scheduler = SessionSyncScheduler();
    addTearDown(scheduler.dispose);
    await scheduler.schedule(const SessionSyncRequest(events: true), (
      _,
      _,
    ) async {
      scheduler.recordMessageSyncResult(succeeded: false);
    });
    expect(scheduler.feedback.value, SessionSyncFeedback.idle);
    await scheduler.schedule(
      const SessionSyncRequest(events: true, showFeedback: true),
      (_, _) async => scheduler.recordMessageSyncResult(succeeded: false),
    );
    expect(scheduler.feedback.value, SessionSyncFeedback.failed);
    await scheduler.schedule(
      const SessionSyncRequest(events: true),
      (_, _) async => scheduler.recordMessageSyncResult(succeeded: true),
    );
    expect(scheduler.feedback.value, SessionSyncFeedback.idle);
  });

  test('invalidate 清除反馈，迟到结果不能再恢复旧加载状态', () async {
    final scheduler = SessionSyncScheduler();
    addTearDown(scheduler.dispose);
    final release = Completer<void>();
    final done = scheduler.schedule(
      const SessionSyncRequest(events: true, showFeedback: true),
      (_, _) async {
        await release.future;
        scheduler.recordMessageSyncResult(succeeded: false);
      },
    );
    scheduler.invalidate();
    expect(scheduler.feedback.value, SessionSyncFeedback.idle);
    release.complete();
    await done;
    expect(scheduler.feedback.value, SessionSyncFeedback.idle);
  });
}
