import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';
import 'package:remote_vibecoding_mobile/services/gateway_endpoint.dart';

void main() {
  const relayBaseUrl = 'https://relay.rcodex.org/gw-1234567890abcdef';
  const lanBaseUrl = 'http://192.168.1.10:8787';

  AuthConfig relayConfig() {
    return const AuthConfig(
      baseUrl: relayBaseUrl,
      lanBaseUrl: lanBaseUrl,
      connectionMode: GatewayConnectionMode.autoLan,
      username: 'admin',
      token: 'gateway-token',
    );
  }

  test('Relay 配置在局域网可达时优先使用局域网 Gateway', () async {
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async =>
          GatewayProbeResult(baseUrl: baseUrl, reachable: true),
    );

    final selected = await resolver.resolve(relayConfig());

    expect(selected.baseUrl, lanBaseUrl);
    expect(resolver.shouldRetryPrimary(relayConfig(), selected), isTrue);
    expect(resolver.primaryConfig(relayConfig()).baseUrl, relayBaseUrl);
  });

  test('Relay 配置在局域网不可达时回退公网 Relay 路径', () async {
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async =>
          GatewayProbeResult(baseUrl: baseUrl, reachable: false),
    );

    final selected = await resolver.resolve(relayConfig());

    expect(selected.baseUrl, relayBaseUrl);
  });

  test('Relay 基础路径应用到 HTTP、认证、健康检查和 WebSocket', () {
    final config = relayConfig();

    expect(GatewayEndpoint.normalizeBaseUrl('$relayBaseUrl/'), relayBaseUrl);

    expect(
      GatewayEndpoint.buildHttpUri(
        config,
        '/sessions',
        queryParameters: const {'limit': '20'},
      ).toString(),
      '$relayBaseUrl/sessions?limit=20',
    );
    expect(
      GatewayEndpoint.buildLoginUri(relayBaseUrl).path,
      '/gw-1234567890abcdef/auth/login',
    );
    expect(
      GatewayEndpoint.buildCaptchaUri(relayBaseUrl).path,
      '/gw-1234567890abcdef/auth/captcha',
    );
    expect(
      GatewayEndpoint.buildQrLoginUri(relayBaseUrl).path,
      '/gw-1234567890abcdef/auth/qr-login',
    );
    expect(
      GatewayEndpoint.healthUri(relayBaseUrl).path,
      '/gw-1234567890abcdef/healthz',
    );
    final websocketUri = GatewayEndpoint.buildWebSocketUri(
      config,
      sessionId: 'session-1',
      clientType: 'app',
    );
    expect(websocketUri.scheme, 'wss');
    expect(websocketUri.host, 'relay.rcodex.org');
    expect(websocketUri.path, '/gw-1234567890abcdef/ws');
    expect(websocketUri.queryParameters['token'], 'gateway-token');
    expect(websocketUri.queryParameters['sessionId'], 'session-1');
    expect(websocketUri.queryParameters['clientType'], 'app');
    final summaryUri = GatewayEndpoint.buildWebSocketUri(
      config,
      summaryOnly: true,
    );
    expect(summaryUri.path, '/gw-1234567890abcdef/ws');
    expect(summaryUri.queryParameters['subscription'], 'summary');
    expect(websocketUri.queryParameters.containsKey('subscription'), isFalse);
  });

  test('Gateway 地址只允许空路径或单个合法 Gateway ID', () {
    expect(
      GatewayEndpoint.normalizeBaseUrl('http://192.168.1.10:8787/'),
      lanBaseUrl,
    );
    for (final invalid in [
      'https://relay.rcodex.org/admin',
      'https://relay.rcodex.org/gw-1234567890abcdef/console',
      'https://relay.rcodex.org/GW-1234567890ABCDEF',
      'https://relay.rcodex.org/gw-1234567890abcdef?source=qr',
      'https://relay.rcodex.org/gw-1234567890abcdef#console',
      'https://admin@relay.rcodex.org/gw-1234567890abcdef',
      'ftp://relay.rcodex.org/gw-1234567890abcdef',
    ]) {
      expect(
        () => GatewayEndpoint.normalizeBaseUrl(invalid),
        throwsA(isA<FormatException>()),
        reason: invalid,
      );
    }
  });

  test('只把官方 Relay Gateway 根地址识别为中继', () {
    expect(GatewayEndpoint.isRelayGatewayBaseUrl(relayBaseUrl), isTrue);
    expect(
      GatewayEndpoint.gatewayIdFromBaseUrl(relayBaseUrl),
      'gw-1234567890abcdef',
    );

    for (final address in [
      'http://relay.rcodex.org/gw-1234567890abcdef',
      'https://relay.rcodex.org.evil.example/gw-1234567890abcdef',
      'https://example.com/gw-1234567890abcdef',
      lanBaseUrl,
    ]) {
      expect(
        GatewayEndpoint.isRelayGatewayBaseUrl(address),
        isFalse,
        reason: address,
      );
      expect(
        GatewayEndpoint.gatewayIdFromBaseUrl(address),
        isNull,
        reason: address,
      );
    }
  });

  test('用户输入可为官方 Relay 地址自动补充 HTTPS', () {
    expect(
      GatewayEndpoint.normalizeUserInput(
        'relay.rcodex.org/gw-1234567890abcdef',
      ),
      relayBaseUrl,
    );
  });

  test('用户输入保留普通域名和局域网完整地址', () {
    expect(
      GatewayEndpoint.normalizeUserInput('https://gateway.example.com:8443'),
      'https://gateway.example.com:8443',
    );
    expect(GatewayEndpoint.normalizeUserInput(lanBaseUrl), lanBaseUrl);
  });

  test('用户输入拒绝缺少协议的普通地址和异常长地址', () {
    for (final invalid in [
      '',
      'gateway.example.com',
      '192.168.1.10:8787',
      'relay.rcodex.org.evil.example/gw-1234567890abcdef',
      'relay.rcodex.org/gw-invalid',
      'x' * 513,
    ]) {
      expect(
        () => GatewayEndpoint.normalizeUserInput(invalid),
        throwsA(isA<FormatException>()),
        reason: invalid,
      );
    }
  });
}
