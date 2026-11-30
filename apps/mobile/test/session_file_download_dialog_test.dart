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
}
