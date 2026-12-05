import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as path;
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_cache.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';
import 'package:remote_vibecoding_mobile/widgets/session_file_download_dialog.dart';

void main() {
  late Directory root;
  late _DownloadApi api;
  late SessionFileDownloadCache cache;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('markdown-download-test-');
    api = _DownloadApi(root);
    cache = SessionFileDownloadCache(rootDirectoryProvider: () async => root);
  });
  tearDown(() async => root.delete(recursive: true));

  Widget page({
    required Future<bool> Function(String, File) save,
    String href = 'dist/app.hap',
  }) => MaterialApp(
    home: Scaffold(
      body: MarkdownMessageContent(
        text: '[安装包]($href)',
        foregroundColor: Colors.black,
        codeBackgroundColor: Colors.grey,
        quoteAccentColor: Colors.blue,
        gatewayConfig: const AuthConfig(
          baseUrl: 'https://gateway.example.com',
          username: 'test',
          token: 'test-token',
        ),
        sessionId: 'session-1',
        namespaceId: 'namespace-1',
        gatewayApi: api,
        completedDownloadCache: cache,
        fileSaver: save,
      ),
    ),
  );

  testWidgets('下载完成再次点击不下载，取消保存仍能复用本地文件', (tester) async {
    final savedPaths = <String>[];
    await tester.pumpWidget(
      page(
        save: (_, file) async {
          expect(await file.readAsString(), 'old-package');
          savedPaths.add(file.path);
          return false;
        },
      ),
    );
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => savedPaths.length == 1);
    await tester.pumpAndSettle();
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => savedPaths.length == 2);
    await tester.pumpAndSettle();
    expect(api.downloads, 1);
    expect(api.resolves, 2);
    expect(savedPaths[0], savedPaths[1]);
    expect(find.byType(SessionFileDownloadDialog), findsNothing);
  });

  testWidgets('文件名变化重新下载，不能把上一文件作为新包保存', (tester) async {
    final saved = <String>[];
    Future<bool> save(String name, File file) async {
      saved.add('$name:${await file.readAsString()}');
      return false;
    }

    await tester.pumpWidget(page(save: save));
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => saved.length == 1);
    await tester.pumpAndSettle();
    api.content = 'new-package';
    await tester.pumpWidget(page(save: save, href: 'dist/app-new.hap'));
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => saved.length == 2);
    expect(api.downloads, 2);
    expect(saved, ['app.hap:old-package', 'app-new.hap:new-package']);
    await tester.pumpAndSettle();
  });

  testWidgets('同名包更新时间变化后重新下载，大小相同也不复用旧包', (tester) async {
    final saved = <String>[];
    await tester.pumpWidget(
      page(
        save: (_, file) async {
          saved.add(await file.readAsString());
          return false;
        },
      ),
    );
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => saved.length == 1);
    await tester.pumpAndSettle();
    api.content = 'new-package';
    api.modifiedAt = '2026-10-23T02:00:00.000Z';
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => saved.length == 2);
    expect(api.downloads, 2);
    expect(saved, ['old-package', 'new-package']);
    await tester.pumpAndSettle();
  });

  testWidgets('本地文件被回收后重新下载恢复，不返回失效路径', (tester) async {
    final saved = <String>[];
    await tester.pumpWidget(
      page(
        save: (_, file) async {
          expect(await file.readAsString(), 'old-package');
          saved.add(file.path);
          return false;
        },
      ),
    );
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => saved.length == 1);
    await tester.pumpAndSettle();
    await tester.runAsync(() => File(saved.single).delete());
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => saved.length == 2);
    expect(api.downloads, 2);
    await tester.pumpAndSettle();
  });

  testWidgets('取消下载后的迟到结果不落缓存，再点仍执行正常下载', (tester) async {
    var saves = 0;
    api.gate = Completer<void>();
    await tester.pumpWidget(
      page(
        save: (_, _) async {
          saves++;
          return false;
        },
      ),
    );
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => api.downloads == 1);
    // 未完成下载的进度动画不会静止，不能在取消前等待 pumpAndSettle。
    await tester.pump(const Duration(milliseconds: 300));
    expect(api.downloads, 1);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    api.gate!.complete();
    await _waitUntil(tester, () => api.lastDownload != null);
    // 弹窗销毁后的异步清理也要完成，才能核对磁盘状态。
    await _waitUntil(tester, () => !api.lastDownload!.file.existsSync());
    expect(saves, 0);
    api.gate = null;
    await tester.tap(find.text('安装包'));
    await _waitUntil(tester, () => saves == 1);
    expect(api.downloads, 2);
    await tester.pumpAndSettle();
  });
}

Future<void> _waitUntil(WidgetTester tester, bool Function() condition) async {
  for (var attempt = 0; attempt < 200 && !condition(); attempt++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 10)),
    );
    await tester.pump();
  }
  expect(condition(), isTrue, reason: '下载或保存流程未完成');
}

class _DownloadApi extends GatewayApi {
  _DownloadApi(this.root);
  final Directory root;
  int downloads = 0;
  int resolves = 0;
  String content = 'old-package';
  String modifiedAt = '2026-10-23T01:00:00.000Z';
  Completer<void>? gate;
  DownloadedSessionFile? lastDownload;

  @override
  Future<SessionFileLinkModel> resolveSessionFileLink(
    AuthConfig config, {
    required String sessionId,
    required String href,
  }) async {
    resolves++;
    return SessionFileLinkModel(
      relativePath: href,
      displayName: path.basename(href),
      size: content.length,
      modifiedAt: modifiedAt,
      worktreePath: '/workspace',
    );
  }

  @override
  Future<RemoteDocumentModel> fetchSessionTextFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
  }) async => throw const SessionFilePreviewUnavailableException('无法预览');

  @override
  Future<DownloadedSessionFile> downloadSessionFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
    SessionFileDownloadCancellation? cancellation,
    void Function(int, int?)? onProgress,
  }) async {
    downloads++;
    await gate?.future;
    final directory = await root.createTemp('source-');
    final file = await File(
      '${directory.path}/package.hap',
    ).writeAsString(content);
    return lastDownload = DownloadedSessionFile(
      file,
      temporaryDirectory: directory,
    );
  }
}
