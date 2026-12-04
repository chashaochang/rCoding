import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';
import 'package:remote_vibecoding_mobile/services/session_file_save_service.dart';

void main() {
  late HttpServer server;
  late Directory cache;
  late Uri uri;
  late SessionFileDownloadService downloader;
  late Future<void> Function(HttpRequest) handler;
  final requests = <HttpRequest>[];
  final block = Uint8List.fromList(List.generate(64 * 1024, (i) => i % 256));
  var size = 24 * 1024 * 1024 + 13;

  setUp(() async {
    requests.clear();
    size = 24 * 1024 * 1024 + 13;
    cache = await Directory.systemTemp.createTemp('rcoding-download-test-');
    downloader = SessionFileDownloadService(temporaryDirectory: cache);
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    uri = Uri.parse(
      'http://127.0.0.1:${server.port}/sessions/s/files/download',
    );
    handler = (request) async {
      final match = RegExp(
        r'bytes=(\d+)-(\d+)',
      ).firstMatch(request.headers.value('range')!);
      final start = int.parse(match!.group(1)!);
      final requestedEnd = int.parse(match.group(2)!);
      final end = requestedEnd < size ? requestedEnd : size - 1;
      request.response.statusCode = 206;
      request.response.headers.set('etag', '"version-1"');
      request.response.headers.set('content-range', 'bytes $start-$end/$size');
      request.response.contentLength = end - start + 1;
      for (var offset = start; offset <= end; offset += block.length) {
        final length = end - offset + 1;
        request.response.add(
          length < block.length ? block.sublist(0, length) : block,
        );
      }
    };
    server.listen((request) async {
      requests.add(request);
      try {
        await handler(request);
        await request.response.close();
      } catch (_) {
        // 取消下载后客户端主动关闭连接属于预期行为。
      }
    });
  });

  tearDown(() async {
    await server.close(force: true);
    await cache.delete(recursive: true);
  });

  Future<DownloadedSessionFile> download({
    SessionFileDownloadCancellation? cancellation,
    void Function(int, int?)? onProgress,
  }) => downloader.download(
    uri: uri,
    headers: {'Authorization': 'Bearer test-token'},
    fileName: '你好 archive.zip',
    errorMessage: (response) =>
        (jsonDecode(response.body) as Map)['message'].toString(),
    cancellation: cancellation,
    onProgress: onProgress,
  );

  test('超过20MiB顺序下载到文件，长度哈希、鉴权与版本一致', () async {
    var received = 0;
    int? total;
    final result = await download(
      onProgress: (count, length) {
        received = count;
        total = length;
      },
    );
    final expected = await sha256
        .bind(
          Stream<List<int>>.fromIterable([
            ...Iterable.generate(size ~/ block.length, (_) => block),
            block.sublist(0, size % block.length),
          ]),
        )
        .single;
    expect(await result.file.openRead().transform(sha256).single, expected);
    expect(await result.file.length(), size);
    expect(received, size);
    expect(total, size);
    expect(requests.length, 7);
    expect(
      requests.every(
        (r) => r.headers.value('authorization') == 'Bearer test-token',
      ),
      true,
    );
    expect(
      requests
          .skip(1)
          .every((r) => r.headers.value('if-match') == '"version-1"'),
      true,
    );
    expect(
      requests.map((r) => r.headers.value('range')).first,
      'bytes=0-4194303',
    );
    await result.dispose();
    expect(await cache.list().isEmpty, true);
  });

  test('空文件和旧网关完整响应均可保存', () async {
    handler = (request) async {
      request.response.statusCode = 416;
      request.response.headers.set('content-range', 'bytes */0');
    };
    final empty = await download();
    expect(await empty.file.length(), 0);
    await empty.dispose();
    handler = (request) async {
      request.response.add([1, 2, 3]);
    };
    final legacy = await download();
    expect(await legacy.file.readAsBytes(), [1, 2, 3]);
    await legacy.dispose();
  });

  test('下一段版本变化停止下载并清理整个缓存', () async {
    final original = handler;
    handler = (request) async {
      if (requests.length == 1) return original(request);
      request.response.statusCode = 412;
      request.response.headers.contentType = ContentType.json;
      request.response.write(jsonEncode({'message': '文件已变化，请重新下载。'}));
    };
    await expectLater(download(), throwsA(isA<Exception>()));
    expect(requests.length, 2);
    expect(await cache.list().isEmpty, true);
  });

  test('错误范围及实际短响应被拒绝并清理缓存', () async {
    handler = (request) async {
      request.response.statusCode = 206;
      request.response.headers.set('etag', '"version-1"');
      request.response.headers.set('content-range', 'bytes 0-1023/1024');
      request.response.add([1, 2, 3]);
    };
    await expectLater(download(), throwsA(isA<Exception>()));
    expect(await cache.list().isEmpty, true);
    handler = (request) async {
      request.response.statusCode = 206;
      request.response.headers.set('etag', '"version-1"');
      request.response.headers.set('content-range', 'bytes 1-3/4');
      request.response.add([1, 2, 3]);
    };
    await expectLater(download(), throwsA(isA<Exception>()));
    expect(await cache.list().isEmpty, true);
  });

  test('传输期间取消立即关闭请求，不发下一段并删除临时文件', () async {
    final cancellation = SessionFileDownloadCancellation();
    await expectLater(
      download(
        cancellation: cancellation,
        onProgress: (_, _) => cancellation.cancel(),
      ),
      throwsA(isA<SessionFileDownloadCancelled>()),
    );
    expect(requests.length, 1);
    expect(await cache.list().isEmpty, true);
    await expectLater(
      download(cancellation: cancellation),
      throwsA(isA<SessionFileDownloadCancelled>()),
    );
    expect(requests.length, 1);
  });

  test('App文件下载不受普通接口短总超时影响', () async {
    handler = (request) async {
      for (var i = 0; i < 10; i++) {
        request.response.add([i]);
        await request.response.flush();
        await Future<void>.delayed(const Duration(milliseconds: 15));
      }
    };
    final result =
        await const GatewayApi(
          requestTimeout: Duration(milliseconds: 5),
        ).downloadSessionFile(
          AuthConfig(
            baseUrl: 'http://127.0.0.1:${server.port}',
            token: 't',
            username: 'u',
            connectionMode: GatewayConnectionMode.primaryOnly,
          ),
          sessionId: 's',
          path: 'slow.bin',
        );
    expect(await result.file.readAsBytes(), List.generate(10, (i) => i));
    await result.dispose();
  });

  test('无进展超时终止下载且清理缓存', () async {
    downloader = SessionFileDownloadService(
      temporaryDirectory: cache,
      idleTimeout: const Duration(milliseconds: 30),
    );
    handler = (request) async {
      request.response.add([1]);
      await request.response.flush();
      await Future<void>.delayed(const Duration(milliseconds: 120));
    };
    await expectLater(download(), throwsA(isA<TimeoutException>()));
    expect(await cache.list().isEmpty, true);
  });

  test('系统保存只传文件路径，不复制大文件字节', () async {
    final source = File('${cache.path}/large.bin');
    final output = await source.open(mode: FileMode.write);
    await output.truncate(32 * 1024 * 1024);
    await output.close();
    final service = SessionFileSaveService(
      nativeInvoker: (method, arguments) async {
        expect(method, 'saveFile');
        expect(arguments, {'path': source.path, 'fileName': 'large.bin'});
        return true;
      },
    );
    expect(await service.save('large.bin', source), true);
  });
}
