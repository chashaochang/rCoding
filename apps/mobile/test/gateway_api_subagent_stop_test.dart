import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('停止接口能力、鉴权、编码、去重及旧 Gateway 兼容', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    var responseCode = 200;
    Map<String, dynamic>? body;
    String? path;
    String? authorization;
    server.listen((request) async {
      path = request.uri.path;
      authorization = request.headers.value('authorization');
      request.response.statusCode = responseCode;
      if (request.method == 'POST') {
        body =
            jsonDecode(await utf8.decoder.bind(request).join())
                as Map<String, dynamic>;
        request.response.write(
          jsonEncode({
            'results': [
              {'threadId': 'a', 'status': 'requested'},
            ],
          }),
        );
      } else {
        request.response.write(
          jsonEncode({
            'targets': [
              {'threadId': 'a'},
              {'threadId': 'b', 'stopStatus': 'pending'},
            ],
          }),
        );
      }
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      token: 'fixture',
      username: 'fixture',
    );
    const api = GatewayApi();
    expect(await api.fetchSubagentStopTargets(config, 's'), {
      'a': '',
      'b': 'pending',
    });
    expect(path, '/sessions/s/subagents/stop');
    expect(authorization, 'Bearer fixture');
    expect(await api.stopSubagents(config, 's', ['a', 'a']), {
      'a': 'requested',
    });
    expect(body, {
      'threadIds': ['a'],
    });
    responseCode = 404;
    expect(await api.fetchSubagentStopTargets(config, 's'), isEmpty);
    responseCode = 401;
    await expectLater(
      api.fetchSubagentStopTargets(config, 's'),
      throwsException,
    );
    await expectLater(api.stopSubagents(config, 's', []), throwsArgumentError);
    await expectLater(
      api.stopSubagents(config, 's', List.generate(21, (i) => '$i')),
      throwsArgumentError,
    );
  });
}
