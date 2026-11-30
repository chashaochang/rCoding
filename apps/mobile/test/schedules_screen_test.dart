import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_task.dart';
import 'package:remote_vibecoding_mobile/screens/schedules_screen.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_task_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/schedules/schedule_auto_refresh.dart';
import 'support/schedules_fixture.dart';

void main() {
  testWidgets('首屏只读任务，切换记录才请求，筛选与服务端分页正确', (tester) async {
    final repo = FakeSchedules()..total = 51;
    await tester.pumpWidget(
      MaterialApp(home: SchedulesScreen(repository: repo)),
    );
    await tester.pumpAndSettle();
    expect(repo.taskReads, 1);
    expect(repo.runReads, 0);
    expect(repo.changes, 0);
    await tester.tap(find.byKey(const ValueKey('schedule-status-filter')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('已暂停'));
    await tester.pumpAndSettle();
    expect(repo.filter, 'paused');
    await tester.scrollUntilVisible(
      find.text('加载更多'),
      400,
      scrollable: find
          .descendant(
            of: find.byKey(const ValueKey('schedule-list-0')),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.tap(find.text('加载更多'));
    await tester.pumpAndSettle();
    expect(repo.offsets.last, 50);
    await tester.tap(find.text('执行记录'));
    await tester.pumpAndSettle();
    expect(repo.runReads, 1);
    expect(find.text('每日研发进度简报'), findsOneWidget);
    final reads = repo.taskReads;
    await tester.tap(find.text('任务').first);
    await tester.pumpAndSettle();
    expect(repo.taskReads, reads);
    expect(find.text('任务 50'), findsOneWidget);
    // 返回任务页保留分页与阅读位置，再回顶部验证筛选值。
    expect(repo.filter, 'paused');
    final scroll = tester.state<ScrollableState>(
      find
          .descendant(
            of: find.byKey(const ValueKey('schedule-list-0')),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    scroll.position.jumpTo(0);
    await tester.pump();
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('schedule-status-filter')),
        matching: find.text('已暂停'),
      ),
      findsOneWidget,
    );
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('旧空间慢响应不覆盖新空间', (tester) async {
    final old = FakeSchedules()
      ..pendingTasks = Completer<SchedulePage<ScheduledTask>>();
    final next = FakeSchedules(namespace: 'space-b')
      ..currentTask = ScheduledTask.fromJson(taskJson(name: '新空间任务'));
    await tester.pumpWidget(
      MaterialApp(home: SchedulesScreen(repository: old)),
    );
    await tester.pumpWidget(
      MaterialApp(home: SchedulesScreen(repository: next)),
    );
    await tester.pumpAndSettle();
    old.pendingTasks!.complete(
      SchedulePage(
        [ScheduledTask.fromJson(taskJson(name: '旧空间任务'))],
        total: 1,
        offset: 0,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('新空间任务'), findsOneWidget);
    expect(find.text('旧空间任务'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('覆盖路由、后台和销毁停止轮询', (tester) async {
    var reads = 0;
    final nav = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: nav,
        home: ScheduleAutoRefresh(
          interval: const Duration(seconds: 1),
          onRefresh: () async {
            reads++;
          },
          child: const Text('home'),
        ),
      ),
    );
    await tester.pump(const Duration(seconds: 1));
    expect(reads, 1);
    nav.currentState!.push(
      MaterialPageRoute<void>(
        builder: (_) => const Scaffold(body: Text('cover')),
      ),
    );
    await tester.pumpAndSettle();
    final coveredReads = reads;
    await tester.pump(const Duration(seconds: 5));
    expect(reads, coveredReads);
    nav.currentState!.pop();
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 1));
    expect(reads, greaterThan(coveredReads));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    final pausedReads = reads;
    await tester.pump(const Duration(seconds: 5));
    expect(reads, pausedReads);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump(const Duration(seconds: 1));
    expect(reads, pausedReads + 1);
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 5));
    expect(reads, pausedReads + 1);
  });
  testWidgets('立即执行确认后锁住重复点击，取消不写入', (tester) async {
    final repo = FakeSchedules()..pendingRun = Completer();
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleTaskScreen(repository: repo, taskId: 'task'),
      ),
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('立即执行'));
    await tester.tap(find.text('立即执行'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(repo.starts, 0);
    await tester.tap(find.text('立即执行'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('确认'));
    await tester.pumpAndSettle();
    expect(repo.starts, 1);
    await tester.tap(find.text('立即执行'));
    await tester.pump();
    expect(repo.starts, 1);
    await tester.pumpWidget(const SizedBox());
  });
}
