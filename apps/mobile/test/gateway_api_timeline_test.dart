import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';

void main() {
  test('Timeline 接口解析分页数据并携带游标', () async {
    Uri? requestUri;
    final server = await _startServer((request) async {
      requestUri = request.uri;
      await _writeJson(request, HttpStatus.ok, {
        'items': [
          {
            'itemId': 'item-1',
            'sessionId': 'session-1',
            'kind': 'assistant_message',
            'createdAt': '2026-09-16T00:00:00.000Z',
            'text': '完成',
          },
        ],
        'hasMore': true,
        'nextCursor': 'before:41',
        'snapshotSequence': 42,
        'latestSequence': 43,
      });
    });
    addTearDown(() => server.close(force: true));

    final page = await _api.fetchSessionTimeline(
      _config(server),
      'session-1',
      limit: 80,
      cursor: 'before:42',
    );

    expect(requestUri?.path, '/sessions/session-1/timeline');
    expect(requestUri?.queryParameters, {'limit': '80', 'cursor': 'before:42'});
    expect(page.items.single.itemId, 'item-1');
    expect(page.hasMore, isTrue);
    expect(page.nextCursor, 'before:41');
    expect(page.snapshotSequence, 42);
    expect(page.latestSequence, 43);
  });

  test('Timeline 接口返回 404 时抛出网关错误', () async {
    final server = await _startServer((request) async {
      await _writeJson(request, HttpStatus.notFound, {'error': 'not_found'});
    });
    addTearDown(() => server.close(force: true));

    await expectLater(
      _api.fetchSessionTimeline(_config(server), 'session-1'),
      throwsA(
        isA<GatewayApiException>().having(
          (error) => error.statusCode,
          'statusCode',
          HttpStatus.notFound,
        ),
      ),
    );
  });

  test('Timeline 接口返回服务错误时不伪装为空页', () async {
    final server = await _startServer((request) async {
      await _writeJson(request, HttpStatus.internalServerError, {
        'error': 'timeline_unavailable',
      });
    });
    addTearDown(() => server.close(force: true));

    await expectLater(
      _api.fetchSessionTimeline(_config(server), 'session-1'),
      throwsA(isA<GatewayApiException>()),
    );
  });

  test('Timeline 接口返回非法 JSON 时抛出解析错误', () async {
    final server = await _startServer((request) async {
      request.response.statusCode = HttpStatus.ok;
      request.response.write('not-json');
      await request.response.close();
    });
    addTearDown(() => server.close(force: true));

    await expectLater(
      _api.fetchSessionTimeline(_config(server), 'session-1'),
      throwsA(isA<Exception>()),
    );
  });

  test('Timeline 无响应时由统一网络层超时，不把失败伪装成历史起点', () async {
    final server = await _startServer((_) async {});
    addTearDown(() => server.close(force: true));
    await expectLater(
      const GatewayApi(
        requestTimeout: Duration(milliseconds: 100),
      ).fetchSessionTimeline(_config(server), 'session-1'),
      throwsA(
        isA<Exception>().having(
          (error) => error.toString(),
          'message',
          contains('网关响应超时'),
        ),
      ),
    );
  });
}

const _api = GatewayApi(requestTimeout: Duration(seconds: 1));

AuthConfig _config(HttpServer server) => AuthConfig(
  baseUrl: 'http://${server.address.address}:${server.port}',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

Future<HttpServer> _startServer(
  Future<void> Function(HttpRequest request) handler,
) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen(handler);
  return server;
}

Future<void> _writeJson(
  HttpRequest request,
  int statusCode,
  Map<String, dynamic> body,
) async {
  request.response.statusCode = statusCode;
  request.response.headers.contentType = ContentType.json;
  request.response.write(jsonEncode(body));
  await request.response.close();
}
