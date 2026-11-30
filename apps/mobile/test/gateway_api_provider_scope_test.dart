import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('记忆与插件请求携带所选 Provider，独立实例不会污染默认 API', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final calls = <String?>[];
    server.listen((request) async {
      calls.add(request.headers.value('X-Rcodex-Provider-Id'));
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode(
          request.uri.path == '/codex/memory'
              ? {
                  'config': {'supported': true, 'enabled': false},
                }
              : {'items': [], 'errors': [], 'truncated': false},
        ),
      );
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'tester',
      token: 'test-token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    const api = GatewayApi();
    await api.forProvider('compatible').fetchCodexMemorySettings(config);
    await api.forProvider('compatible').fetchCodexPlugins(config);
    await api.forProvider('official').resetCodexMemory(config);
    await api.fetchCodexMemorySettings(config);
    expect(calls, ['compatible', 'compatible', 'official', null]);
    expect(api.providerId, isNull);
  });
}
