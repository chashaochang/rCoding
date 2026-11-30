import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('问答状态校准有界读取且保留发送中、已回答，提交透传全部题目与幂等标识', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final queries = <Map<String, String>>[];
    Map<String, dynamic>? body;
    server.listen((request) async {
      if (request.method == 'GET') {
        queries.add(request.uri.queryParameters);
        request.response.write(
          jsonEncode({
            'requests': [
              {
                'id': 'sending',
                'sessionId': 's',
                'status': 'sending',
                'revision': 1,
              },
              {
                'id': 'submitted',
                'sessionId': 's',
                'status': 'submitted',
                'revision': 2,
              },
            ],
          }),
        );
      } else {
        body =
            jsonDecode(await utf8.decoder.bind(request).join())
                as Map<String, dynamic>;
        request.response.write(
          jsonEncode({
            'request': {'id': 'r', 'sessionId': 's', 'status': 'submitted'},
          }),
        );
      }
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      token: 'test',
      username: 'test',
    );
    const api = GatewayApi();
    final requests = await api.fetchInputRequests(config, 's');
    expect(queries.single, {'limit': '128'});
    expect(requests.map((r) => r.status), ['sending', 'submitted']);
    await api.fetchInputRequests(config, 's', pendingOnly: true);
    expect(queries.last, {'limit': '128', 'status': 'pending'});
    await api.resolveInputRequest(
      config,
      sessionId: 's',
      requestId: 'r',
      answers: {
        'q1': ['电脑'],
      },
      submissionId: 'stable',
      skippedQuestionIds: ['q2'],
      continueAfterTurn: true,
    );
    expect(body, {
      'answers': {
        'q1': ['电脑'],
      },
      'submissionId': 'stable',
      'skippedQuestionIds': ['q2'],
      'continueAfterTurn': true,
    });
    await api.resolveInputRequest(
      config,
      sessionId: 's',
      requestId: 'r',
      answers: {},
      submissionId: 'cancel-stable',
      cancel: true,
    );
    expect(body!['cancel'], isTrue);
    expect(body!['answers'], isEmpty);
    await api.resolveInputRequest(
      config,
      sessionId: 's',
      requestId: 'r',
      answers: {
        'q1': ['手机', 'A,B', '其他设备'],
      },
      submissionId: 'multi',
    );
    expect(body!['answers'], {
      'q1': ['手机', 'A,B', '其他设备'],
    });
    expect(body!.containsKey('cancel'), isFalse);
  });
}
