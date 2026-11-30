import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_quality.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';

void main() {
  test('被动HTTP记录复用原请求，HTTP错误不误判为断网且只保留安全字段', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    var requests = 0;
    server.listen((request) async {
      requests++;
      request.response.statusCode = requests == 1 ? 200 : 400;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({
          'error': 'bad_request',
          'requestId': 'req_abcdef0123456789',
          'message': 'private-token /private/path',
        }),
      );
      await request.response.close();
    });
    final quality = GatewayConnectionQuality();
    addTearDown(quality.dispose);
    final api = GatewayApi(connectionQuality: quality);
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'u',
      token: 'private-token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    await api.fetchProtocolCapabilities(config);
    await api.fetchProtocolCapabilities(config);
    expect(requests, 2);
    final snapshot = quality.snapshot(config);
    expect(snapshot.reachable, isTrue);
    expect(snapshot.latestLatencyMs, isNotNull);
    expect(snapshot.events, hasLength(2));
    expect(snapshot.errors.single.code, 'bad_request');
    expect(snapshot.errors.single.requestId, 'req_abcdef0123456789');
  });

  test('HTTP 成功后记录实际局域网地址', () async {
    final server = await _startProtocolServer();
    addTearDown(() => server.close(force: true));
    final tracker = GatewayConnectionPathTracker();
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async =>
          GatewayProbeResult(baseUrl: baseUrl, reachable: true),
    );
    final api = GatewayApi(
      resolver: resolver,
      connectionPathTracker: tracker,
      requestTimeout: const Duration(seconds: 1),
    );
    final config = AuthConfig(
      baseUrl: 'https://gateway.example.com',
      lanBaseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.autoLan,
    );

    await api.fetchProtocolCapabilities(config);

    expect(tracker.value.kind, GatewayConnectionPathKind.lanDirect);
    expect(tracker.value.baseUrl, _baseUrl(server));
  });

  test('局域网请求失败后只记录成功回退的主地址', () async {
    final primaryServer = await _startProtocolServer();
    addTearDown(() => primaryServer.close(force: true));
    final unavailableServer = await HttpServer.bind(
      InternetAddress.loopbackIPv4,
      0,
    );
    final unavailableBaseUrl = _baseUrl(unavailableServer);
    await unavailableServer.close(force: true);

    final tracker = GatewayConnectionPathTracker();
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async =>
          GatewayProbeResult(baseUrl: baseUrl, reachable: true),
    );
    final api = GatewayApi(
      resolver: resolver,
      connectionPathTracker: tracker,
      requestTimeout: const Duration(seconds: 1),
    );
    final config = AuthConfig(
      baseUrl: _baseUrl(primaryServer),
      lanBaseUrl: unavailableBaseUrl,
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.autoLan,
    );

    await api.fetchProtocolCapabilities(config);

    expect(tracker.value.kind, GatewayConnectionPathKind.primaryDirect);
    expect(tracker.value.baseUrl, _baseUrl(primaryServer));
  });

  test('HTTP 请求完全失败时不更新路径', () async {
    final unavailableServer = await HttpServer.bind(
      InternetAddress.loopbackIPv4,
      0,
    );
    final unavailableBaseUrl = _baseUrl(unavailableServer);
    await unavailableServer.close(force: true);
    final tracker = GatewayConnectionPathTracker();
    final api = GatewayApi(
      connectionPathTracker: tracker,
      requestTimeout: const Duration(milliseconds: 200),
    );
    final config = AuthConfig(
      baseUrl: unavailableBaseUrl,
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    await api.fetchProtocolCapabilities(config);

    expect(tracker.value.kind, GatewayConnectionPathKind.unknown);
  });
}

Future<HttpServer> _startProtocolServer() async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen((request) async {
    request.response.statusCode = HttpStatus.ok;
    request.response.headers.contentType = ContentType.json;
    request.response.write(jsonEncode(<String, dynamic>{}));
    await request.response.close();
  });
  return server;
}

String _baseUrl(HttpServer server) =>
    'http://${server.address.address}:${server.port}';
