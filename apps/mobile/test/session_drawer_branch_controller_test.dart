import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_drawer_branch_controller.dart';

const _config = AuthConfig(
  baseUrl: 'https://example.com',
  username: 'test',
  token: 'test',
);
RemoteSessionModel _session({String provider = 'codex', String? binding}) =>
    RemoteSessionModel.fromJson({
      'id': 'source',
      'provider': provider,
      'providerConfigId': binding,
      'status': 'completed',
      'prompt': '原始问题',
    });

class _FakeApi extends GatewayApi {
  final calls = <({String source, String requestId})>[];
  Future<RemoteSessionModel> Function()? response;

  @override
  Future<RemoteSessionModel> branchSession(
    AuthConfig config, {
    required String sessionId,
    required String requestId,
    String? lastTurnId,
    String? targetProviderConfigId,
    String? model,
    bool useExcerpt = false,
  }) {
    expect(lastTurnId, isNull);
    calls.add((source: sessionId, requestId: requestId));
    return response?.call() ??
        Future.value(
          RemoteSessionModel.fromJson({
            'id': 'branch-${calls.length}',
            'provider': 'codex',
            'forkedFromSessionId': sessionId,
            'status': 'completed',
          }),
        );
  }
}

void main() {
  test('重复点击只创建一个分支，成功结果保留来源且没有启动轮次', () async {
    final api = _FakeApi();
    final pending = Completer<RemoteSessionModel>();
    api.response = () => pending.future;
    final controller = SessionDrawerBranchController(api: api);
    final first = controller.branch(
      namespaceId: 'a',
      config: _config,
      sessionId: 'source',
    );
    final duplicate = await controller.branch(
      namespaceId: 'a',
      config: _config,
      sessionId: 'source',
    );
    expect(duplicate, isNull);
    expect(api.calls, hasLength(1));
    pending.complete(
      RemoteSessionModel.fromJson({
        'id': 'branch',
        'provider': 'codex',
        'forkedFromSessionId': 'source',
        'status': 'completed',
      }),
    );
    final result = await first;
    expect(result?.forkedFromSessionId, 'source');
    expect(result?.activeTurnId, isNull);
    expect(api.calls.single.requestId, matches(RegExp(r'^[a-f0-9]{32}$')));
  });

  test('失败重试复用请求标识，成功后再次分支使用新标识', () async {
    final api = _FakeApi()
      ..response = () => Future.error(StateError('timeout'));
    final controller = SessionDrawerBranchController(api: api);
    Future<RemoteSessionModel?> run() => controller.branch(
      namespaceId: 'a',
      config: _config,
      sessionId: 'source',
    );
    await expectLater(run(), throwsStateError);
    await expectLater(run(), throwsStateError);
    expect(api.calls[0].requestId, api.calls[1].requestId);
    api.response = null;
    expect((await run())?.id, 'branch-3');
    expect(api.calls[0].requestId, api.calls[2].requestId);
    await run();
    expect(api.calls[3].requestId, isNot(api.calls[0].requestId));
  });

  test('空间、网关和账号隔离失败请求，切回原空间仍能安全重试', () async {
    final api = _FakeApi()
      ..response = () => Future.error(StateError('timeout'));
    final controller = SessionDrawerBranchController(api: api);
    for (final (namespace, config) in [
      ('a', _config),
      ('b', _config),
      ('a', _config.copyWith(baseUrl: 'https://another.example.com')),
      ('a', _config.copyWith(username: 'another')),
      ('a', _config),
    ]) {
      await expectLater(
        controller.branch(
          namespaceId: namespace,
          config: config,
          sessionId: 'source',
        ),
        throwsStateError,
      );
    }
    expect(
      api.calls.take(4).map((call) => call.requestId).toSet(),
      hasLength(4),
    );
    expect(api.calls.last.requestId, api.calls.first.requestId);
  });

  test('失败请求最多保留16项，淘汰最早项且保留后续项重试标识', () async {
    final api = _FakeApi()
      ..response = () => Future.error(StateError('timeout'));
    final controller = SessionDrawerBranchController(api: api);
    Future<void> fail(String id) => expectLater(
      controller.branch(namespaceId: 'a', config: _config, sessionId: id),
      throwsStateError,
    );
    for (var index = 0; index < 17; index++) {
      await fail('$index');
    }
    await fail('1');
    expect(api.calls.last.requestId, api.calls[1].requestId);
    await fail('0');
    expect(api.calls.last.requestId, isNot(api.calls.first.requestId));
  });

  test('菜单能力遵循Provider缓存，禁用、缺失或不支持时隐藏分支', () {
    AgentProviderConfigModel provider({
      bool enabled = true,
      bool fork = true,
    }) => AgentProviderConfigModel.fromJson({
      'id': 'binding',
      'type': 'codex',
      'enabled': enabled,
      'capabilities': {
        'actions': {'fork': fork},
      },
    });
    final bound = _session(binding: 'binding');
    expect(canBranchDrawerSession(bound, [provider()]), isTrue);
    expect(canBranchDrawerSession(bound, [provider(enabled: false)]), isFalse);
    expect(canBranchDrawerSession(bound, [provider(fork: false)]), isFalse);
    expect(canBranchDrawerSession(bound, []), isFalse);
    expect(canBranchDrawerSession(bound, null), isTrue);
    for (final name in [
      'claude-code',
      'pi-agent',
      'deepseek-harness',
      'unknown',
    ]) {
      expect(canBranchDrawerSession(_session(provider: name), null), isFalse);
    }
  });
}
