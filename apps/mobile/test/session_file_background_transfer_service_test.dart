import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_file_background_transfer_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcodex/session_file');

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('下载开始和结束成对获取、释放鸿蒙后台任务', () async {
    final calls = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call.method);
          return call.method == 'beginBackgroundDownload';
        });

    final lease = await const SessionFileBackgroundTransferService().acquire();
    await lease.release();
    await lease.release();

    expect(calls, ['beginBackgroundDownload', 'endBackgroundDownload']);
  });

  test('平台不支持后台任务时不影响前台下载流程', () async {
    final lease = await const SessionFileBackgroundTransferService().acquire();
    await lease.release();
  });

  testWidgets('大量分片回调合并为每秒一次，保留最新大小且进度不倒退', (tester) async {
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });
    final lease = await const SessionFileBackgroundTransferService().acquire(
      fileName: 'large.bin',
    );
    for (var i = 1; i <= 10000; i++) {
      lease.updateProgress(i, 20000);
    }
    await tester.pump(const Duration(milliseconds: 999));
    expect(calls.length, 1);
    await tester.pump(const Duration(milliseconds: 1));
    expect(calls.length, 2);
    expect(calls.last.method, 'updateBackgroundDownload');
    expect(calls.last.arguments['received'], 10000);
    expect(calls.last.arguments['total'], 20000);
    expect(calls.last.arguments['bytesPerSecond'], greaterThan(0));
    expect(calls.first.arguments['fileName'], 'large.bin');
    expect(calls.first.arguments['taskId'], calls.last.arguments['taskId']);
    lease.updateProgress(9000, 20000);
    await tester.pump(const Duration(seconds: 1));
    expect(calls.last.arguments['received'], 10000);
    await lease.release(outcome: SessionFileDownloadOutcome.completed);
    lease.updateProgress(20000, 20000);
    await tester.pump(const Duration(seconds: 2));
    expect(calls.length, 4);
    expect(calls.last.method, 'endBackgroundDownload');
    expect(calls.last.arguments['outcome'], 'completed');
  });

  testWidgets('断流后无需新进度回调也会归零，归零后停止空刷新', (tester) async {
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });
    final lease = await const SessionFileBackgroundTransferService().acquire();
    lease.updateProgress(1024, 4096);
    await tester.pump(const Duration(seconds: 1));
    expect(calls.last.arguments['bytesPerSecond'], greaterThan(0));
    await tester.pump(const Duration(seconds: 1));
    expect(calls.last.arguments['bytesPerSecond'], 0);
    expect(calls.last.arguments['received'], 1024);
    final stoppedCount = calls.length;
    await tester.pump(const Duration(seconds: 30));
    expect(calls.length, stoppedCount);
    lease.updateProgress(2048, 4096);
    await tester.pump(const Duration(seconds: 1));
    expect(calls.last.arguments['bytesPerSecond'], greaterThan(0));
    await lease.release();
    await tester.pump(const Duration(seconds: 2));
    expect(calls.last.method, 'endBackgroundDownload');
  });

  testWidgets('慢通知只允许一个在途更新，终态等待更新后再发送', (tester) async {
    final inFlight = Completer<void>();
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          if (call.method == 'updateBackgroundDownload') await inFlight.future;
          return true;
        });
    final lease = await const SessionFileBackgroundTransferService().acquire();
    lease.updateProgress(100, 1000);
    await tester.pump(const Duration(seconds: 1));
    lease.updateProgress(900, 1000);
    await tester.pump(const Duration(seconds: 10));
    expect(calls.length, 2);
    final release = lease.release(outcome: SessionFileDownloadOutcome.failed);
    await tester.pump();
    expect(calls.length, 2);
    inFlight.complete();
    await tester.pump();
    await release;
    await tester.pump(const Duration(seconds: 2));
    expect(calls.length, 3);
    expect(calls.last.arguments['outcome'], 'failed');
  });

  testWidgets('保活拒绝、通知异常不影响下载收尾且任务互相隔离', (tester) async {
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          if (call.method == 'beginBackgroundDownload') return false;
          throw PlatformException(code: 'notification_denied');
        });
    final first = await const SessionFileBackgroundTransferService().acquire();
    final second = await const SessionFileBackgroundTransferService().acquire();
    expect(calls[0].arguments['taskId'], isNot(calls[1].arguments['taskId']));
    first.updateProgress(10, null);
    await tester.pump(const Duration(seconds: 1));
    await first.release();
    await second.release();
    expect(
      calls.where((call) => call.method == 'endBackgroundDownload').length,
      2,
    );
    expect(calls.last.arguments['outcome'], 'cancelled');
  });
}
