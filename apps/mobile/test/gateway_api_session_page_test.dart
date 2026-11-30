import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/session_page.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('分页 API 发送 limit/cursor/visibility 并解析摘要', () async {
    Uri? requestUri;
    final server = await _startServer((request) async {
      requestUri = request.uri;
      await _writeJson(request, HttpStatus.ok, {
        'items': [_sessionJson('active')],
        'nextCursor': 'next-page',
        'hasMore': true,
        'summary': {
          'totalCount': 12,
          'waitingApprovalCount': 1,
          'runningCount': 2,
          'resumableCount': 3,
          'historyOnlyCount': 6,
        },
      });
    });
    addTearDown(() => server.close(force: true));

    final page = await _api.fetchSessionPage(
      _config(server),
      visibility: SessionVisibility.active,
      limit: 50,
      cursor: 'cursor-value',
    );

    expect(requestUri?.path, '/sessions');
    expect(requestUri?.queryParameters, {
      'limit': '50',
      'visibility': 'active',
      'cursor': 'cursor-value',
    });
    expect(page.items.single.id, 'active');
    expect(page.nextCursor, 'next-page');
    expect(page.hasMore, isTrue);
    expect(page.summary.totalCount, 12);
  });

  test('分页 API 拒绝旧 sessions 对象响应', () async {
    final server = await _startServer((request) async {
      await _writeJson(request, HttpStatus.ok, {
        'sessions': [
          _sessionJson('active'),
          _sessionJson('hidden', hidden: true),
        ],
      });
    });
    addTearDown(() => server.close(force: true));

    await expectLater(
      _api.fetchSessionPage(
        _config(server),
        visibility: SessionVisibility.hidden,
      ),
      throwsA(
        predicate((error) => error.toString().contains('网关返回了无法识别的会话列表数据')),
      ),
    );
  });

  test('分页 API 收到 404 时不再回退无参数 sessions', () async {
    final uris = <Uri>[];
    final server = await _startServer((request) async {
      uris.add(request.uri);
      await _writeJson(request, HttpStatus.notFound, {'error': 'not_found'});
    });
    addTearDown(() => server.close(force: true));

    await expectLater(
      _api.fetchSessionPage(
        _config(server),
        visibility: SessionVisibility.active,
      ),
      throwsA(isA<Exception>()),
    );

    expect(uris, hasLength(1));
    expect(uris.single.hasQuery, isTrue);
  });
}

const _api = GatewayApi(requestTimeout: Duration(seconds: 1));

AuthConfig _config(HttpServer server) => AuthConfig(
  baseUrl: 'http://${server.address.address}:${server.port}',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

Map<String, dynamic> _sessionJson(String id, {bool hidden = false}) => {
  'id': id,
  'provider': 'codex',
  'title': id,
  'workspacePath': '/tmp',
  'status': 'completed',
  'command': 'codex',
  'args': const [],
  'prompt': id,
  'createdAt': '2026-08-26T08:00:00.000Z',
  'lastUpdatedAt': '2026-08-26T08:00:00.000Z',
  if (hidden) 'hiddenAt': '2026-08-26T09:00:00.000Z',
};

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
