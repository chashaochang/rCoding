import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/auth_service.dart';

void main() {
  test('健康检查保留 Relay Gateway 路径', () async {
    Uri? requestedUri;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      requestedUri = request.uri;
      request.response.statusCode = HttpStatus.ok;
      await request.response.close();
    });

    await const AuthService().checkGateway(
      'http://${server.address.address}:${server.port}/gw-1234567890abcdef',
    );

    expect(requestedUri?.path, '/gw-1234567890abcdef/healthz');
  });

  test('登录请求始终提交验证码字段', () async {
    Map<String, dynamic>? requestBody;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      expect(request.method, 'POST');
      expect(request.uri.path, '/auth/login');
      requestBody =
          jsonDecode(await utf8.decoder.bind(request).join())
              as Map<String, dynamic>;
      request.response.statusCode = HttpStatus.ok;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({'username': 'tester', 'token': 'token-1'}),
      );
      await request.response.close();
    });

    final config = await const AuthService().login(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      password: 'secret',
      captchaId: '',
      captchaAnswer: '',
    );

    expect(requestBody, containsPair('captchaId', ''));
    expect(requestBody, containsPair('captchaAnswer', ''));
    expect(config.token, 'token-1');
  });

  test('登录请求会清理验证码字段两侧空白', () async {
    Map<String, dynamic>? requestBody;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      requestBody =
          jsonDecode(await utf8.decoder.bind(request).join())
              as Map<String, dynamic>;
      request.response.statusCode = HttpStatus.ok;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({'username': 'tester', 'token': 'token-2'}),
      );
      await request.response.close();
    });

    await const AuthService().login(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      password: 'secret',
      captchaId: ' captcha-1 ',
      captchaAnswer: ' 7 ',
    );

    expect(requestBody, containsPair('captchaId', 'captcha-1'));
    expect(requestBody, containsPair('captchaAnswer', '7'));
  });
}
