import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('旧Gateway缺少历史接口时提示升级，不伪造提交或回退其他接口', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    var count = 0;
    server.listen((request) async {
      count++;
      request.response.statusCode = HttpStatus.notFound;
      await request.response.close();
    });
    await expectLater(
      const GatewayApi().fetchWorkspaceGitHistory(
        AuthConfig(
          baseUrl: 'http://127.0.0.1:${server.port}',
          username: 'test',
          token: 'token',
          connectionMode: GatewayConnectionMode.primaryOnly,
        ),
        workspacePath: '/workspace',
      ),
      throwsA(predicate((error) => error.toString().contains('请升级 Gateway'))),
    );
    expect(count, 1);
  });
  test('提交历史复用认证和网关前缀，游标不丢失，每页最多20条', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    Uri? uri;
    String? auth;
    var count = 0;
    server.listen((request) async {
      uri = request.uri;
      auth = request.headers.value(HttpHeaders.authorizationHeader);
      count++;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({'state': 'repository', 'entries': [], 'hasMore': false}),
      );
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}/gw-1234567890abcdef',
      username: 'test',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    await const GatewayApi().fetchWorkspaceGitHistory(
      config,
      workspacePath: '/workspace/带 空格',
      limit: 9999,
      cursor: 'opaque-cursor.signature',
    );
    expect(uri?.path, '/gw-1234567890abcdef/filesystem/workspace/git-history');
    expect(uri?.queryParameters, {
      'workspacePath': '/workspace/带 空格',
      'limit': '20',
      'cursor': 'opaque-cursor.signature',
    });
    expect(auth, 'Bearer token');
    expect(count, 1);
  });
  test('Git HTTP 复用认证、保留路径前缀和有界分页，每次只发送一次请求', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    Uri? requestUri;
    String? auth;
    var count = 0;
    server.listen((request) async {
      requestUri = request.uri;
      auth = request.headers.value(HttpHeaders.authorizationHeader);
      count++;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({
          'state': 'not-repository',
          'offset': 2000,
          'entries': <Map<String, dynamic>>[],
        }),
      );
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}/gw-1234567890abcdef',
      username: 'test',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final page = await const GatewayApi().fetchWorkspaceGitStatus(
      config,
      workspacePath: '/workspace/带 空格',
      offset: 9999,
      limit: 9999,
    );
    expect(page.isRepository, isFalse);
    expect(
      requestUri?.path,
      '/gw-1234567890abcdef/filesystem/workspace/git-status',
    );
    expect(requestUri?.queryParameters, {
      'workspacePath': '/workspace/带 空格',
      'offset': '2000',
      'limit': '50',
    });
    expect(auth, 'Bearer token');
    expect(count, 1);
  });
}
