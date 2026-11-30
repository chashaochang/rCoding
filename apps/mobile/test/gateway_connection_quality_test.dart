import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_quality.dart';

const config = AuthConfig(
  baseUrl: 'http://private-gw:8787',
  username: 'private-user',
  token: 'private-token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

void main() {
  test('按凭据隔离，采集有界、HTTP 错误仍是网络可达', () {
    final quality = GatewayConnectionQuality();
    addTearDown(quality.dispose);
    expect(quality.snapshot(config).latestLatencyMs, isNull);
    for (var i = 0; i < 100; i++) {
      quality.recordHttp(
        config,
        statusCode: 503,
        elapsed: const Duration(milliseconds: 10),
        code: 'sk-secret',
        requestId: 'http://private-gw/token',
      );
    }
    final snapshot = quality.snapshot(config);
    expect(snapshot.reachable, isTrue);
    expect(snapshot.events.length, 20);
    expect(snapshot.errors.length, 10);
    expect(snapshot.errors.first.code, 'http_error');
    expect(snapshot.errors.first.requestId, isNull);
    expect(
      quality
          .snapshot(
            const AuthConfig(
              baseUrl: 'http://private-gw:8787',
              username: 'private-user',
              token: 'other-token',
              connectionMode: GatewayConnectionMode.primaryOnly,
            ),
          )
          .events,
      isEmpty,
    );
  });
  test('多实时连接独立计数，正常离页不算断线', () {
    final quality = GatewayConnectionQuality();
    addTearDown(quality.dispose);
    quality.recordSocket(config, 'a', true);
    quality.recordSocket(config, 'b', true);
    quality.recordSocket(config, 'a', false, unexpected: true);
    quality.recordSocket(config, 'a', false, unexpected: true);
    expect(quality.snapshot(config).socketConnected, isTrue);
    expect(quality.snapshot(config).disconnects, 1);
    quality.recordSocket(config, 'a', true);
    expect(quality.snapshot(config).reconnects, 1);
    quality.recordSocket(config, 'a', false);
    quality.recordSocket(config, 'b', false);
    expect(quality.snapshot(config).disconnects, 1);
  });
  test('最多八个网关身份，不采集写请求耗时作为网络延迟', () {
    final quality = GatewayConnectionQuality();
    addTearDown(quality.dispose);
    for (var i = 0; i < 20; i++) {
      final owner = AuthConfig(
        baseUrl: 'http://gw$i:8787',
        username: 'u',
        token: 't',
      );
      quality.recordHttp(
        owner,
        statusCode: 200,
        elapsed: const Duration(seconds: 75),
        sampleLatency: false,
      );
      expect(quality.snapshot(owner).latestLatencyMs, isNull);
      expect(quality.snapshot(owner).lastSuccessAt, isNotNull);
    }
    expect(quality.identityCount, 8);
  });
}
