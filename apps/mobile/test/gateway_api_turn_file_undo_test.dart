import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/turn_file_undo.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';

void main() {
  test('按需预览和写入共用认证，动作只携带凭证与稳定请求标识', () async {
    final requests = <String>[];
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((req) async {
      requests.add(req.method);
      expect(req.uri.path, '/sessions/s1/turns/t1/file-undo');
      expect(req.headers.value('Authorization'), 'Bearer test-token');
      if (req.method == 'POST') {
        expect(jsonDecode(await utf8.decoder.bind(req).join()), {
          'action': 'undo',
          'token': 'preview',
          'requestId': 'request-stable-0001',
        });
      }
      req.response.write(jsonEncode(_preview));
      await req.response.close();
    });
    const api = GatewayApi();
    final config = _config(server);
    final preview = await api.fetchTurnFileUndo(
      config,
      sessionId: 's1',
      turnId: 't1',
    );
    expect(preview.canExecute, isTrue);
    expect(preview.files.single.conflict, isFalse);
    await api.executeTurnFileUndo(
      config,
      sessionId: 's1',
      turnId: 't1',
      request: const TurnFileUndoRequest(
        action: 'undo',
        token: 'preview',
        requestId: 'request-stable-0001',
      ),
    );
    expect(requests, ['GET', 'POST']);
  });

  test('旧 Gateway、缺失会话和冲突有不同错误，超时不自动重复写入', () async {
    final responses = [
      (404, 'not_found'),
      (404, 'record_missing'),
      (409, 'conflict'),
    ];
    var posts = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((req) async {
      await req.drain<void>();
      if (req.method == 'POST') {
        posts++;
        await Future<void>.delayed(const Duration(milliseconds: 120));
      } else {
        final response = responses.removeAt(0);
        req.response.statusCode = response.$1;
        req.response.write(jsonEncode({'error': response.$2}));
      }
      await req.response.close();
    });
    for (final expected in [
      'undo_gateway_upgrade_required',
      'record_missing',
      'conflict',
    ]) {
      await expectLater(
        const GatewayApi().fetchTurnFileUndo(
          _config(server),
          sessionId: 's1',
          turnId: 't1',
        ),
        throwsA(
          isA<GatewayApiException>().having(
            (error) => error.code,
            'code',
            expected,
          ),
        ),
      );
    }
    await expectLater(
      const GatewayApi(
        sessionStartupTimeout: Duration(milliseconds: 25),
      ).executeTurnFileUndo(
        _config(server),
        sessionId: 's1',
        turnId: 't1',
        request: const TurnFileUndoRequest(
          action: 'undo',
          token: 'preview',
          requestId: 'request-timeout-0001',
        ),
      ),
      throwsException,
    );
    await Future<void>.delayed(const Duration(milliseconds: 150));
    expect(posts, 1);
  });
}

AuthConfig _config(HttpServer server) => AuthConfig(
  baseUrl: 'http://127.0.0.1:${server.port}',
  username: 'tester',
  token: 'test-token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);
const _preview = {
  'state': 'ready',
  'action': 'undo',
  'token': 'preview',
  'files': [
    {'path': 'lib/main.dart', 'conflict': false},
  ],
};
