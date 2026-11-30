import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_list_refresh_scheduler.dart';

void main() {
  test('列表刷新在途期间的多次请求只执行一次尾随刷新', () async {
    final scheduler = SessionListRefreshScheduler();
    final firstRelease = Completer<void>();
    var runs = 0;
    var concurrent = 0;
    var maxConcurrent = 0;

    Future<void> refresh() async {
      runs += 1;
      concurrent += 1;
      maxConcurrent = concurrent > maxConcurrent ? concurrent : maxConcurrent;
      if (runs == 1) {
        await firstRelease.future;
      }
      concurrent -= 1;
    }

    final first = scheduler.schedule(refresh);
    await Future<void>.delayed(Duration.zero);
    final second = scheduler.schedule(refresh);
    final third = scheduler.schedule(refresh);

    expect(runs, 1);
    firstRelease.complete();
    await Future.wait([first, second, third]);

    expect(runs, 2);
    expect(maxConcurrent, 1);
  });

  test('列表刷新失效后不会执行旧空间的尾随请求', () async {
    final scheduler = SessionListRefreshScheduler();
    final firstRelease = Completer<void>();
    var runs = 0;

    Future<void> refresh() async {
      runs += 1;
      if (runs == 1) {
        await firstRelease.future;
      }
    }

    final first = scheduler.schedule(refresh);
    await Future<void>.delayed(Duration.zero);
    scheduler.schedule(refresh);
    scheduler.invalidate();
    firstRelease.complete();
    await first;

    expect(runs, 1);
    expect(scheduler.hasPendingWork, isFalse);
  });
}
