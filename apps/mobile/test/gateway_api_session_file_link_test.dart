import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  // 本文件以真实本地 HTTP 验证下载与 MethodChannel 联动，不使用组件测试的 400 替身。
  HttpOverrides.global = null;
  const channel = MethodChannel('rcodex/session_file');
  late HttpServer server;
  late AuthConfig config;
  var slowDownload = false;
  var rejectDownload = false;
  Completer<void>? progressNotification;
  final requests = <({String path, String? authorization, String? href})>[];

  setUp(() async {
    requests.clear();
    slowDownload = false;
    rejectDownload = false;
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'token-1',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    server.listen((request) async {
      requests.add((
        path: request.uri.path,
        authorization: request.headers.value(HttpHeaders.authorizationHeader),
        href: request.uri.queryParameters['href'],
      ));
      if (request.uri.path.endsWith('/files/resolve')) {
        request.response.headers.contentType = ContentType.json;
        request.response.write(
          jsonEncode({
            'file': {
              'relativePath': 'lib/你好 world.dart',
              'displayName': '你好 world.dart',
              'size': 16,
              'modifiedAt': '2026-07-26T08:00:00.000Z',
              'line': 12,
            },
          }),
        );
      } else if (request.uri.path.endsWith('/files/content')) {
        request.response.headers.contentType = ContentType.text;
        request.response.write('void main() {}');
      } else if (request.uri.path.endsWith('/files/download')) {
        if (rejectDownload) {
          request.response.statusCode = HttpStatus.forbidden;
        } else if (slowDownload) {
          request.response.bufferOutput = false;
          request.response.contentLength = 4;
          request.response.add([1, 2]);
          await request.response.flush();
          await progressNotification!.future.timeout(
            const Duration(seconds: 5),
          );
          request.response.add([3, 4]);
        } else {
          request.response.add([1, 2, 3, 4]);
        }
      } else {
        request.response.statusCode = HttpStatus.notFound;
      }
      await request.response.close();
    });
  });

  tearDown(() async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
    await server.close(force: true);
  });

  test('App 解析、预览和下载会话文件均使用 Bearer Token', () async {
    const api = GatewayApi();
    const href = '/workspace/lib/你好 world.dart:12';
    final file = await api.resolveSessionFileLink(
      config,
      sessionId: 'session-1',
      href: href,
    );
    final document = await api.fetchSessionTextFile(
      config,
      sessionId: 'session-1',
      path: file.relativePath,
    );
    final downloaded = await api.downloadSessionFile(
      config,
      sessionId: 'session-1',
      path: file.relativePath,
    );

    expect(file.line, 12);
    expect(document.markdown, 'void main() {}');
    expect(await downloaded.file.readAsBytes(), [1, 2, 3, 4]);
    await downloaded.dispose();
    expect(requests.map((item) => item.path), [
      '/sessions/session-1/files/resolve',
      '/sessions/session-1/files/content',
      '/sessions/session-1/files/download',
    ]);
    expect(requests.first.href, href);
    expect(
      requests.every((item) => item.authorization == 'Bearer token-1'),
      true,
    );
  });

  test('Gateway 下载将文件名、真实进度和成功终态传给原生通知', () async {
    slowDownload = true;
    progressNotification = Completer<void>();
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          if (call.method == 'updateBackgroundDownload' &&
              !progressNotification!.isCompleted) {
            progressNotification!.complete();
          }
          return true;
        });
    final file = await const GatewayApi().downloadSessionFile(
      config,
      sessionId: 's',
      path: 'dir/file.bin',
    );
    await file.dispose();
    expect(calls.first.arguments['fileName'], 'file.bin');
    final update = calls.firstWhere(
      (call) => call.method == 'updateBackgroundDownload',
    );
    expect(update.arguments['received'], 2);
    expect(update.arguments['total'], 4);
    expect(update.arguments['bytesPerSecond'], greaterThan(0));
    expect(calls.last.method, 'endBackgroundDownload');
    expect(calls.last.arguments['outcome'], 'completed');
  });

  test('Gateway 下载异常和取消发送各自终态，不误报完成', () async {
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });
    rejectDownload = true;
    await expectLater(
      const GatewayApi().downloadSessionFile(
        config,
        sessionId: 's',
        path: 'file.bin',
      ),
      throwsA(isA<Exception>()),
    );
    expect(calls.last.arguments['outcome'], 'failed');
    final cancellation = SessionFileDownloadCancellation()..cancel();
    await expectLater(
      const GatewayApi().downloadSessionFile(
        config,
        sessionId: 's',
        path: 'file.bin',
        cancellation: cancellation,
      ),
      throwsA(isA<SessionFileDownloadCancelled>()),
    );
    expect(calls.last.arguments['outcome'], 'cancelled');
  });
}
