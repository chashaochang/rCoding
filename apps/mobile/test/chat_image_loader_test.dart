import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_loader.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';

ChatImageSourceModel _source(
  String id, {
  String token = 'one',
  String session = 's',
}) => ChatImageSourceModel(
  originalSource: '$id.png',
  displayLabel: id,
  uri: Uri.parse('https://images.example/$id.png'),
  headers: {'Authorization': 'Bearer $token'},
  namespaceId: 'n',
  sessionId: session,
);

void main() {
  late Directory root;
  GeneratedImageCacheService cacheService() =>
      GeneratedImageCacheService(rootDirectoryProvider: () async => root);
  setUp(() async {
    root = await Directory.systemTemp.createTemp('image-loader-');
  });
  tearDown(() async {
    await root.delete(recursive: true);
  });
  test('正文和浮图合并进行中请求并复用结果，凭据与会话隔离', () async {
    final cache = cacheService();
    final response = Completer<http.Response>();
    var requests = 0;
    final client = MockClient((request) {
      requests++;
      return requests == 1
          ? response.future
          : Future.value(http.Response.bytes([2], 200));
    });
    await http.runWithClient(() async {
      final source = _source('shared');
      final body = resolveChatImage(source, cache);
      final rail = resolveChatImage(_source('shared'), cache);
      expect(identical(body, rail), isTrue);
      response.complete(http.Response.bytes([1], 200));
      final result = await body;
      expect(await rail, same(result));
      for (var i = 0; i < 120; i++) {
        expect(await resolveChatImage(_source('shared'), cache), same(result));
      }
      expect(requests, 1);
      await resolveChatImage(_source('shared', token: 'two'), cache);
      await resolveChatImage(_source('shared', session: 'other'), cache);
      expect(requests, 3);
    }, () => client);
  });

  test('失败不缓存，显式重试绕过短期结果', () async {
    var requests = 0;
    final cache = cacheService();
    final source = _source('retry');
    await http.runWithClient(
      () async {
        expect(await resolveChatImage(source, cache), isNull);
        final result = await resolveChatImage(source, cache);
        expect(result, isNotNull);
        expect(await resolveChatImage(source, cache), same(result));
        final refreshed = await resolveChatImage(source, cache, refresh: true);
        expect(refreshed, isNot(same(result)));
        expect(await (refreshed!.provider as FileImage).file.readAsBytes(), [
          3,
        ]);
        expect(requests, 3);
      },
      () => MockClient((request) async {
        requests++;
        return http.Response.bytes([requests], requests == 1 ? 503 : 200);
      }),
    );
  });

  test('缓存文件损坏后点击重试会用重新下载的完整内容修复', () async {
    var requests = 0;
    final cache = cacheService();
    final source = _source('corrupt-retry');
    final bytes = [137, 80, 78, 71, 13, 10, 26, 10];
    await http.runWithClient(
      () async {
        final first = await resolveChatImage(source, cache);
        final file = (first!.provider as FileImage).file;
        await file.writeAsBytes([0, 1, 2], flush: true);
        final retried = await resolveChatImage(source, cache, refresh: true);
        expect(requests, 2);
        expect(
          await (retried!.provider as FileImage).file.readAsBytes(),
          bytes,
        );
        final reopened = await resolveChatImage(source, cacheService());
        expect(
          await (reopened!.provider as FileImage).file.readAsBytes(),
          bytes,
        );
        expect(requests, 2);
      },
      () => MockClient((_) async {
        requests++;
        return http.Response.bytes(bytes, 200);
      }),
    );
  });

  test('超过16张图片仍从磁盘复用，重建缓存服务不会再次下载', () async {
    var requests = 0;
    final cache = cacheService();
    await http.runWithClient(
      () async {
        for (var i = 0; i < 17; i++) {
          await resolveChatImage(_source('bounded-$i'), cache);
        }
        expect(requests, 17);
        await resolveChatImage(_source('bounded-16'), cache);
        expect(requests, 17);
        await resolveChatImage(_source('bounded-0'), cache);
        expect(requests, 17);
        final reopened = await resolveChatImage(
          _source('bounded-0'),
          cacheService(),
        );
        expect(reopened!.provider, isA<FileImage>());
        expect(requests, 17);
      },
      () => MockClient((request) async {
        requests++;
        return http.Response.bytes([1], 200);
      }),
    );
  });

  test('原始内存预算32MiB，不能因图片数量少就持续保留大图', () async {
    final cache = cacheService();
    final first = ChatImageSourceModel(
      originalSource: 'large-one',
      displayLabel: '',
      uri: null,
      bytes: Uint8List(17 * 1024 * 1024),
    );
    final second = ChatImageSourceModel(
      originalSource: 'large-two',
      displayLabel: '',
      uri: null,
      bytes: Uint8List(17 * 1024 * 1024),
    );
    final old = await resolveChatImage(first, cache);
    await resolveChatImage(second, cache);
    expect(await resolveChatImage(first, cache), isNot(same(old)));
  });

  test('无长度响应超过25MiB即停止读取并关闭连接', () async {
    var chunks = 0;
    final client = _StreamingClient(() async* {
      for (var i = 0; i < 30; i++) {
        chunks++;
        yield Uint8List(1024 * 1024);
      }
    });
    await http.runWithClient(() async {
      expect(
        await resolveChatImage(_source('oversized'), cacheService()),
        isNull,
      );
      expect(chunks, 26);
      expect(client.closed, isTrue);
    }, () => client);
  });

  test('缓存文件被系统回收后重新下载，清理后的进行中下载不再写回', () async {
    final cache = cacheService();
    var requests = 0;
    final pending = Completer<http.Response>();
    final started = Completer<void>();
    await http.runWithClient(
      () async {
        final source = _source('removed');
        final first = await resolveChatImage(source, cache);
        await (first!.provider as FileImage).file.delete();
        final second = await resolveChatImage(source, cache);
        expect(await (second!.provider as FileImage).file.exists(), isTrue);
        expect(requests, 2);
        final loading = resolveChatImage(_source('pending'), cache);
        await started.future;
        await cache.clearAll();
        pending.complete(http.Response.bytes([4], 200));
        expect(await loading, isNotNull);
        expect((await cache.getUsage()).fileCount, 0);
        await resolveChatImage(source, cache);
        expect(requests, 4);
      },
      () => MockClient((request) async {
        requests++;
        if (request.url.path == '/pending.png') {
          started.complete();
          return pending.future;
        }
        return http.Response.bytes([requests], 200);
      }),
    );
  });
}

class _StreamingClient extends http.BaseClient {
  _StreamingClient(this.stream);
  final Stream<List<int>> Function() stream;
  bool closed = false;
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async =>
      http.StreamedResponse(stream(), 200);
  @override
  void close() => closed = true;
}
