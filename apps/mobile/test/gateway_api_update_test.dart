import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';

void main() {
  test('状态、下载和重启共用所选空间认证与 Relay 前缀', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final requests = <String>[];
    server.listen((request) async {
      requests.add('${request.method} ${request.uri.path}');
      expect(request.headers.value('Authorization'), 'Bearer selected-token');
      expect(request.headers.value('Cache-Control'), 'no-cache');
      if (request.method == 'POST') {
        expect(await utf8.decoder.bind(request).join(), '{}');
      }
      request.response.statusCode = request.method == 'GET' ? 200 : 202;
      request.response.write(
        jsonEncode({
          'status': {'phase': 'idle', 'currentVersion': '1.5.1'},
        }),
      );
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}/gw-1234567890abcdef',
      username: 'user',
      token: 'selected-token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    const api = GatewayApi();
    await api.fetchGatewayUpdateStatus(config);
    await api.downloadGatewayUpdate(config);
    await api.restartGatewayUpdate(config);
    expect(requests, [
      'GET /gw-1234567890abcdef/console-api/gateway-update',
      'POST /gw-1234567890abcdef/console-api/gateway-update/download',
      'POST /gw-1234567890abcdef/console-api/gateway-update/restart',
    ]);
  });

  test('只读取版本清单字段，兼容缺少新版 Provider 诊断的 Gateway', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      expect(request.uri.path, '/diagnostics');
      request.response.write(
        jsonEncode({
          'gatewayUpdate': {'latestVersion': '1.5.2', 'hasUpdate': true},
        }),
      );
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'u',
      token: 't',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final update = await const GatewayApi().fetchGatewayUpdateInfo(config);
    expect(update.latestVersion, '1.5.2');
    expect(update.hasUpdate, isTrue);
  });

  test('写请求 LAN 超时不会自动改发主线路', () async {
    final lan = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final primary = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() async {
      await lan.close(force: true);
      await primary.close(force: true);
    });
    var lanWrites = 0;
    var primaryWrites = 0;
    lan.listen((request) async {
      lanWrites++;
      await request.drain<void>();
      await Future<void>.delayed(const Duration(milliseconds: 150));
      await request.response.close();
    });
    primary.listen((request) async {
      primaryWrites++;
      await request.response.close();
    });
    final api = GatewayApi(
      requestTimeout: const Duration(milliseconds: 30),
      resolver: GatewayConnectionResolver(
        probe: (url, timeout) async =>
            GatewayProbeResult(baseUrl: url, reachable: true),
      ),
    );
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${primary.port}',
      lanBaseUrl: 'http://127.0.0.1:${lan.port}',
      username: 'user',
      token: 't',
      connectionMode: GatewayConnectionMode.autoLan,
    );
    await expectLater(api.downloadGatewayUpdate(config), throwsException);
    await expectLater(api.restartGatewayUpdate(config), throwsException);
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(lanWrites, 2);
    expect(primaryWrites, 0);
  });

  test('404和401提供安全错误，拒绝伪成功或错误状态体', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final replies = [404, 401, 409, 500, 200];
    server.listen((request) async {
      request.response.statusCode = replies.removeAt(0);
      request.response.write(
        jsonEncode({
          'error': 'private/path secret',
          'message': 'secret',
          'status': {'phase': 'success'},
        }),
      );
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'user',
      token: 't',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    for (final code in [404, 401, 409, 500]) {
      await expectLater(
        const GatewayApi().fetchGatewayUpdateStatus(config),
        throwsA(
          isA<GatewayApiException>()
              .having((e) => e.statusCode, 'status', code)
              .having(
                (e) => e.message.contains('secret'),
                'safe message',
                isFalse,
              ),
        ),
      );
    }
    await expectLater(
      const GatewayApi().fetchGatewayUpdateStatus(config),
      throwsFormatException,
    );
  });
}
