import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  late HttpServer server;
  late AuthConfig config;
  final requests = <({String path, String? authorization, String? href})>[];

  setUp(() async {
    requests.clear();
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
        request.response.add([1, 2, 3, 4]);
      } else {
        request.response.statusCode = HttpStatus.notFound;
      }
      await request.response.close();
    });
  });

  tearDown(() async {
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
}
