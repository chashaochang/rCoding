import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/extension_center.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

import 'support/fake_relay_e2ee_http_server.dart';

void main() {
  test('扩展来源与分类忽略未知字段并保留运行时能力', () {
    final source = ExtensionSourceModel.fromJson({
      'sourceId': 'deepseek-harness:dsh-1',
      'providerId': 'dsh-1',
      'providerType': 'deepseek-harness',
      'runtimeType': 'deepseek-harness',
      'displayName': '本机 DSH',
      'enabled': true,
      'availability': 'available',
      'unknownSourceField': {'future': true},
      'categories': [
        {
          'id': 'agent-presets',
          'label': 'Agent 模式',
          'mode': 'read',
          'requiresWorkspace': false,
          'unknownCategoryField': 1,
        },
        {
          'id': 'skills',
          'label': 'Skills',
          'mode': 'context-required',
          'requiresWorkspace': true,
          'reason': '需要已有会话',
        },
      ],
    });

    expect(source.sourceId, 'deepseek-harness:dsh-1');
    expect(source.runtime, ExtensionRuntimeType.deepSeekHarness);
    expect(source.availability, ExtensionSourceAvailability.available);
    expect(source.categories, hasLength(2));
    expect(source.categories.last.mode, ExtensionCategoryMode.contextRequired);
    expect(source.categories.last.requiresWorkspace, isTrue);
    expect(source.categories.last.reason, '需要已有会话');
  });

  test('Claude 扩展条目解析固定模型与所属插件', () {
    final agent = RuntimeExtensionItemModel.fromJson({
      'kind': 'claude-agent',
      'id': 'agent:reviewer',
      'name': 'reviewer',
      'scope': 'global',
      'model': 'sonnet',
    });
    final skill = RuntimeExtensionItemModel.fromJson({
      'kind': 'claude-skill',
      'id': 'skill:package:deploy',
      'name': 'deploy',
      'scope': 'package',
      'pluginName': 'acme-tools',
      'model': '  ',
    });

    expect(agent.model, 'sonnet');
    expect(agent.pluginName, isNull);
    expect(skill.pluginName, 'acme-tools');
    expect(skill.model, isNull);
  });

  test('运行时扩展列表解析脱敏条目与未来字段', () {
    final result = RuntimeExtensionListModel.fromJson({
      'sourceId': 'pi-agent:pi-1',
      'category': 'skills',
      'mode': 'read',
      'truncated': true,
      'statusMessage': '只读目录',
      'future': 'ignored',
      'items': [
        {
          'kind': 'pi-skill',
          'id': 'debug',
          'name': 'debug',
          'displayName': 'Debug Skill',
          'description': '安全调试',
          'scope': 'workspace',
          'enabled': true,
          'modelInvocable': true,
          'futureItemField': ['ignored'],
        },
      ],
      'errors': [
        {'message': '部分目录不可读', 'code': 'future-code'},
      ],
    });

    expect(result.sourceId, 'pi-agent:pi-1');
    expect(result.category, 'skills');
    expect(result.mode, ExtensionCategoryMode.read);
    expect(result.truncated, isTrue);
    expect(result.items.single.displayName, 'Debug Skill');
    expect(result.items.single.scope, 'workspace');
    expect(result.items.single.modelInvocable, isTrue);
    expect(result.errors.single.message, '部分目录不可读');
  });

  test('来源接口返回 404 时直接抛出错误', () async {
    final server = await _startServer((request) async {
      expect(request.uri.path, '/extensions/sources');
      await _writeJson(request, HttpStatus.notFound, {'error': 'not_found'});
    });
    addTearDown(() => server.close(force: true));

    await expectLater(
      _api.fetchExtensionSources(_config(server)),
      throwsA(isA<Exception>()),
    );
  });

  test('来源接口非 404 错误继续抛出', () async {
    final server = await _startServer((request) async {
      await _writeJson(request, HttpStatus.unauthorized, {
        'error': 'unauthorized',
      });
    });
    addTearDown(() => server.close(force: true));

    await expectLater(
      _api.fetchExtensionSources(_config(server)),
      throwsA(isA<Exception>()),
    );
  });

  test('运行时分类请求携带来源、分类、工作区与刷新参数', () async {
    Uri? requestUri;
    final server = await FakeRelayE2eeHttpServer.start(
      gatewayId: 'gw-1234567890abcdef',
      onInnerRequest: (request) async {
        requestUri = request.uri;
        return DecryptedRelayResponse(
          statusCode: HttpStatus.ok,
          body: jsonEncode({
            'sourceId': 'deepseek-harness:dsh-1',
            'category': 'skills',
            'mode': 'read',
            'items': const [],
            'truncated': false,
            'errors': const [],
          }),
        );
      },
    );
    addTearDown(server.close);

    final result = await _api.fetchRuntimeExtensions(
      AuthConfig(
        baseUrl: server.baseUrl,
        username: 'tester',
        token: 'token',
        connectionMode: GatewayConnectionMode.primaryOnly,
      ),
      sourceId: 'deepseek-harness:dsh-1',
      category: 'skills',
      workspacePath: '/data/project',
      refresh: true,
    );

    expect(
      requestUri?.path,
      '/extensions/sources/deepseek-harness:dsh-1/skills',
    );
    expect(requestUri?.queryParameters, {
      'cwd': '/data/project',
      'refresh': 'true',
    });
    expect(result.sourceId, 'deepseek-harness:dsh-1');
  });
}

const _api = GatewayApi(requestTimeout: Duration(seconds: 1));

AuthConfig _config(HttpServer server, {String path = ''}) => AuthConfig(
  baseUrl: 'http://${server.address.address}:${server.port}$path',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

Future<HttpServer> _startServer(
  Future<void> Function(HttpRequest request) handler,
) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen(handler);
  return server;
}

Future<void> _writeJson(
  HttpRequest request,
  int statusCode,
  Map<String, dynamic> body,
) async {
  request.response.statusCode = statusCode;
  request.response.headers.contentType = ContentType.json;
  request.response.write(jsonEncode(body));
  await request.response.close();
}
