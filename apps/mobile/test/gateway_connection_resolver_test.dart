import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';

void main() {
  AuthConfig config({
    GatewayConnectionMode mode = GatewayConnectionMode.autoLan,
    String? lanBaseUrl = 'http://192.168.1.10:8787',
  }) {
    return AuthConfig(
      baseUrl: 'https://code.example.com',
      lanBaseUrl: lanBaseUrl,
      connectionMode: mode,
      username: 'admin',
      token: 'token',
    );
  }

  test('auto mode uses LAN address when probe is reachable', () async {
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async {
        return GatewayProbeResult(baseUrl: baseUrl, reachable: true);
      },
    );

    final resolved = await resolver.resolve(config());

    expect(resolved.baseUrl, 'http://192.168.1.10:8787');
  });

  test(
    'auto mode falls back to primary address when LAN is unreachable',
    () async {
      final resolver = GatewayConnectionResolver(
        probe: (baseUrl, timeout) async {
          return GatewayProbeResult(baseUrl: baseUrl, reachable: false);
        },
      );

      final resolved = await resolver.resolve(config());

      expect(resolved.baseUrl, 'https://code.example.com');
    },
  );

  test('primary only mode does not probe LAN address', () async {
    var probeCount = 0;
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async {
        probeCount += 1;
        return GatewayProbeResult(baseUrl: baseUrl, reachable: true);
      },
    );

    final resolved = await resolver.resolve(
      config(mode: GatewayConnectionMode.primaryOnly),
    );

    expect(resolved.baseUrl, 'https://code.example.com');
    expect(probeCount, 0);
  });

  test('LAN only mode requires LAN address', () async {
    final resolver = GatewayConnectionResolver();

    expect(
      () => resolver.resolve(
        config(mode: GatewayConnectionMode.lanOnly, lanBaseUrl: null),
      ),
      throwsException,
    );
  });

  test('同一局域网地址的并发解析跨实例只探测一次', () async {
    var probeCount = 0;
    final probeCompleter = Completer<GatewayProbeResult>();
    Future<GatewayProbeResult> sharedProbe(String baseUrl, Duration timeout) {
      probeCount += 1;
      return probeCompleter.future;
    }

    final firstResolver = GatewayConnectionResolver(probe: sharedProbe);
    final secondResolver = GatewayConnectionResolver(probe: sharedProbe);
    final resolutions = [
      firstResolver.resolve(config(lanBaseUrl: 'http://192.168.1.20:8787')),
      secondResolver.resolve(config(lanBaseUrl: 'http://192.168.1.20:8787')),
      firstResolver.resolve(config(lanBaseUrl: 'http://192.168.1.20:8787')),
      secondResolver.resolve(config(lanBaseUrl: 'http://192.168.1.20:8787')),
      firstResolver.resolve(config(lanBaseUrl: 'http://192.168.1.20:8787')),
    ];

    await Future<void>.delayed(Duration.zero);
    expect(probeCount, 1);
    probeCompleter.complete(
      const GatewayProbeResult(
        baseUrl: 'http://192.168.1.20:8787',
        reachable: true,
      ),
    );

    final resolved = await Future.wait(resolutions);
    expect(
      resolved.map((item) => item.baseUrl),
      everyElement('http://192.168.1.20:8787'),
    );
  });

  test('局域网探测结果在短缓存内复用并在过期后刷新', () async {
    var probeCount = 0;
    var now = DateTime.utc(2026, 8, 12, 8);
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async {
        probeCount += 1;
        return GatewayProbeResult(baseUrl: baseUrl, reachable: true);
      },
      probeCacheTtl: const Duration(seconds: 2),
      clock: () => now,
    );
    final targetConfig = config(lanBaseUrl: 'http://192.168.1.202:8787');

    await resolver.resolve(targetConfig);
    await resolver.resolve(targetConfig);
    expect(probeCount, 1);

    now = now.add(const Duration(seconds: 3));
    await resolver.resolve(targetConfig);
    expect(probeCount, 2);
  });
}
