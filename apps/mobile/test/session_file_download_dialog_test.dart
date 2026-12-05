import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';
import 'package:remote_vibecoding_mobile/widgets/session_file_download_dialog.dart';

class _DownloadedFile extends DownloadedSessionFile {
  _DownloadedFile() : super(File('test-download'));
  bool disposed = false;
  @override
  Future<void> dispose() async {
    disposed = true;
  }
}

void main() {
  testWidgets('下载完成返回文件，不取消保存流程', (tester) async {
    final completion = Completer<DownloadedSessionFile>();
    SessionFileDownloadResult? result;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                result = await showDialog<SessionFileDownloadResult>(
                  context: context,
                  builder: (_) => SessionFileDownloadDialog(
                    fileName: 'archive.zip',
                    download: (_, _) => completion.future,
                  ),
                );
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump();
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    final file = _DownloadedFile();
    completion.complete(file);
    await tester.pumpAndSettle();
    expect(result?.download, same(file));
    expect(file.disposed, false);
  });

  testWidgets('取消立即关闭弹窗，迟到文件会自动清理', (tester) async {
    final completion = Completer<DownloadedSessionFile>();
    SessionFileDownloadCancellation? token;
    SessionFileDownloadResult? result;
    var returned = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                result = await showDialog<SessionFileDownloadResult>(
                  context: context,
                  barrierDismissible: false,
                  builder: (_) => SessionFileDownloadDialog(
                    fileName: 'archive.zip',
                    download: (cancellation, _) {
                      token = cancellation;
                      return completion.future;
                    },
                  ),
                );
                returned = true;
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump();
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(token?.isCancelled, true);
    expect(returned, true);
    expect(result, null);
    final file = _DownloadedFile();
    completion.complete(file);
    await tester.pump();
    expect(file.disposed, true);
    expect(tester.takeException(), null);
  });

  testWidgets('失败返回错误并关闭进度弹窗', (tester) async {
    final completion = Completer<DownloadedSessionFile>();
    SessionFileDownloadResult? result;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                result = await showDialog<SessionFileDownloadResult>(
                  context: context,
                  builder: (_) => SessionFileDownloadDialog(
                    fileName: 'archive.zip',
                    download: (_, _) => completion.future,
                  ),
                );
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump();
    completion.completeError(Exception('connection failed'));
    await tester.pumpAndSettle();
    expect(result?.error, isA<Exception>());
    expect(find.byType(LinearProgressIndicator), findsNothing);
    expect(tester.takeException(), null);
  });

  testWidgets('线路重试上报较小值时进度条保持单调', (tester) async {
    final completion = Completer<DownloadedSessionFile>();
    late void Function(int, int?) reportProgress;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () {
                showDialog<SessionFileDownloadResult>(
                  context: context,
                  builder: (_) => SessionFileDownloadDialog(
                    fileName: 'archive.zip',
                    download: (_, onProgress) {
                      reportProgress = onProgress;
                      return completion.future;
                    },
                  ),
                );
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump(const Duration(milliseconds: 300));
    reportProgress(80, 80);
    await tester.pump();
    expect(
      tester
          .widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator))
          .value,
      1.0,
    );
    await tester.pump(const Duration(milliseconds: 300));
    reportProgress(20, 100);
    await tester.pump();
    expect(
      tester
          .widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator))
          .value,
      1.0,
    );
    completion.complete(_DownloadedFile());
    await tester.pumpAndSettle();
  });

  for (final removePage in [false, true]) {
    testWidgets(removePage ? '后台下载完成后页面销毁会清理缓存' : '后台下载完成保留文件，返回前台才进入保存流程', (
      tester,
    ) async {
      final completion = Completer<DownloadedSessionFile>();
      final file = _DownloadedFile();
      SessionFileDownloadResult? result;
      var returned = false;
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      addTearDown(() {
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        );
      });
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () async {
                  result = await showDialog<SessionFileDownloadResult>(
                    context: context,
                    builder: (_) => SessionFileDownloadDialog(
                      fileName: 'archive.zip',
                      download: (_, _) => completion.future,
                    ),
                  );
                  returned = true;
                },
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      // 下载中有不定进度动画，固定推进弹窗入场而不等待动画停下。
      await tester.pump(const Duration(milliseconds: 300));
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      completion.complete(file);
      await tester.pump();
      expect(returned, false);
      expect(file.disposed, false);
      if (removePage) {
        // 暂停状态不绘制帧；恢复后的首帧直接销毁页面，不把缓存交给保存调用方。
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        );
        await tester.pumpWidget(const SizedBox.shrink());
        expect(file.disposed, true);
      } else {
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        );
        await tester.pumpAndSettle();
        expect(returned, true);
        expect(result?.download, same(file));
        expect(file.disposed, false);
      }
      expect(tester.takeException(), null);
    });
  }

  testWidgets('App进入后台不会主动取消下载', (tester) async {
    final completion = Completer<DownloadedSessionFile>();
    SessionFileDownloadCancellation? token;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () {
                showDialog<SessionFileDownloadResult>(
                  context: context,
                  builder: (_) => SessionFileDownloadDialog(
                    fileName: 'archive.zip',
                    download: (cancellation, _) {
                      token = cancellation;
                      return completion.future;
                    },
                  ),
                );
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump();
    expect(token?.isCancelled, isFalse);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    completion.complete(_DownloadedFile());
    await tester.pumpAndSettle();
  });
}
