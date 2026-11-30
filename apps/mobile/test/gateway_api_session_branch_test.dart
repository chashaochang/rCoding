import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';

void main() {
  test('分支只提交位置和请求标识，使用独立启动超时，来源可序列化往返', () async {
    final bodies = <Map<String, dynamic>>[];
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      expect(request.method, 'POST');
      expect(request.uri.path, '/sessions/source/branch');
      bodies.add(
        jsonDecode(await utf8.decoder.bind(request).join())
            as Map<String, dynamic>,
      );
      await Future<void>.delayed(const Duration(milliseconds: 80));
      request.response.statusCode = 201;
      request.response.write(jsonEncode({'session': _branchJson}));
      await request.response.close();
    });
    const api = GatewayApi(
      requestTimeout: Duration(milliseconds: 20),
      sessionStartupTimeout: Duration(seconds: 2),
    );
    final config = _config(server);
    final branch = await api.branchSession(
      config,
      sessionId: 'source',
      requestId: 'branch-request-0001',
      lastTurnId: 'turn-1',
    );
    await api.branchSession(
      config,
      sessionId: 'source',
      requestId: 'branch-request-0002',
    );
    await api.branchSession(
      config,
      sessionId: 'source',
      requestId: 'branch-request-0003',
      lastTurnId: 'turn-1',
      targetProviderConfigId: 'target',
      model: 'target-model',
      useExcerpt: true,
    );
    expect(bodies, [
      {'requestId': 'branch-request-0001', 'lastTurnId': 'turn-1'},
      {'requestId': 'branch-request-0002'},
      {
        'requestId': 'branch-request-0003',
        'lastTurnId': 'turn-1',
        'targetProviderConfigId': 'target',
        'model': 'target-model',
        'useExcerpt': true,
      },
    ]);
    final restored = RemoteSessionModel.fromJson(branch.toJson());
    expect(restored.isBranch, isTrue);
    expect(restored.forkedFromSessionId, 'source');
    expect(restored.forkedFromTurnId, 'turn-1');
    expect(restored.forkedFromTitle, '原聊天');
    expect(restored.branchCutoffAt, '2026-10-14T00:00:01.000Z');
    expect(restored.activeTurnId, isNull);
    expect(restored.isResumable, isTrue);
    expect(restored.serviceTier, 'fast');
  });

  test('分支冲突保留错误码，旧网关和来源删除显示不同原因', () async {
    final responses = [
      (409, {'error': 'branch_history_unavailable', 'message': '历史不可用'}),
      (404, {'error': 'not_found'}),
      (404, {'error': 'session_not_found', 'message': '原会话不存在'}),
    ];
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      await request.drain<void>();
      final response = responses.removeAt(0);
      request.response.statusCode = response.$1;
      request.response.write(jsonEncode(response.$2));
      await request.response.close();
    });
    for (final code in [
      'branch_history_unavailable',
      'branch_gateway_upgrade_required',
      'session_not_found',
    ]) {
      await expectLater(
        const GatewayApi().branchSession(
          _config(server),
          sessionId: 'source',
          requestId: 'branch-request-0001',
        ),
        throwsA(
          isA<GatewayApiException>().having(
            (error) => error.code,
            'code',
            code,
          ),
        ),
      );
    }
  });

  test('分支超时不自动重放创建请求', () async {
    var requests = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      requests++;
      await request.drain<void>();
      await Future<void>.delayed(const Duration(milliseconds: 100));
      await request.response.close();
    });
    await expectLater(
      const GatewayApi(
        sessionStartupTimeout: Duration(milliseconds: 30),
      ).branchSession(
        _config(server),
        sessionId: 'source',
        requestId: 'branch-request-0001',
      ),
      throwsA(
        isA<Exception>().having(
          (error) => error.toString(),
          'message',
          contains('网关响应超时'),
        ),
      ),
    );
    await Future<void>.delayed(const Duration(milliseconds: 120));
    expect(requests, 1);
  });
}

AuthConfig _config(HttpServer server) => AuthConfig(
  baseUrl: 'http://127.0.0.1:${server.port}',
  username: 'tester',
  token: 'test-token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

const _branchJson = {
  'id': 'branch',
  'provider': 'codex',
  'title': '原聊天 · 分支',
  'workspacePath': '/tmp',
  'status': 'completed',
  'command': 'codex',
  'args': ['thread/fork'],
  'prompt': '原任务',
  'createdAt': '2026-10-14T00:01:00.000Z',
  'lastUpdatedAt': '2026-10-14T00:01:00.000Z',
  'canResume': true,
  'forkedFromSessionId': 'source',
  'forkedFromTurnId': 'turn-1',
  'forkedFromTitle': '原聊天',
  'branchCutoffAt': '2026-10-14T00:00:01.000Z',
  'serviceTier': 'fast',
};
