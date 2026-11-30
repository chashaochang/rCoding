import 'dart:math';

import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../models/provider_capabilities.dart';
import '../models/remote_session.dart';
import '../utils/single_flight_gate.dart';
import 'gateway_api.dart';
import 'gateway_endpoint.dart';

/// 仅在打开菜单时查询已缓存的配置，不为长列表逐行请求 Provider。
bool canBranchDrawerSession(
  RemoteSessionModel session,
  List<AgentProviderConfigModel>? providers,
) {
  final options = drawerBranchOptions(session, providers);
  return !session.isHidden &&
      !session.handoffPending &&
      (options.native || options.handoff);
}

({bool native, bool handoff}) drawerBranchOptions(
  RemoteSessionModel session,
  List<AgentProviderConfigModel>? providers,
) {
  final binding = providers
      ?.where((p) => p.id == session.providerConfigId)
      .firstOrNull;
  final legacy = providers == null || session.providerConfigId == null;
  final actions =
      binding?.capabilities.actions ??
      ProviderCapabilitiesModel.fallback(
        sessionProvider: session.provider,
      ).actions;
  return (
    native: (binding?.enabled ?? legacy) && actions.canFork,
    handoff:
        !session.isAssistant &&
        const {'codex', 'claude-code'}.contains(session.provider) &&
        (binding?.capabilities.actions.canHandoff ??
            providers?.any((p) => p.capabilities.actions.canHandoff) ??
            false),
  );
}

class SessionDrawerBranchController {
  SessionDrawerBranchController({GatewayApi? api})
    : _api = api ?? const GatewayApi();

  final GatewayApi _api;
  final _gate = SingleFlightGate();
  final _requestIds =
      <
        (String, String, String, String, String?, String?, String?, bool),
        String
      >{};

  Future<RemoteSessionModel?> branch({
    required String namespaceId,
    required AuthConfig config,
    required String sessionId,
    String? lastTurnId,
    String? targetProviderConfigId,
    String? model,
    bool useExcerpt = false,
  }) async {
    RemoteSessionModel? result;
    await _gate.run(() async {
      final key = (
        namespaceId,
        GatewayEndpoint.normalizeBaseUrl(config.baseUrl),
        config.username,
        sessionId,
        lastTurnId,
        targetProviderConfigId,
        model,
        useExcerpt,
      );
      // 超时可能发生在服务端已创建之后：重试沿用请求 ID，避免重复分支。
      // 最多保留 16 个失败请求；成功立即释放，不扫描或复制本地历史。
      final requestId = _requestIds.putIfAbsent(key, () {
        if (_requestIds.length >= 16) {
          _requestIds.remove(_requestIds.keys.first);
        }
        final random = Random.secure();
        return List.generate(
          16,
          (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
        ).join();
      });
      result = await _api.branchSession(
        config,
        sessionId: sessionId,
        requestId: requestId,
        lastTurnId: lastTurnId,
        targetProviderConfigId: targetProviderConfigId,
        model: model,
        useExcerpt: useExcerpt,
      );
      _requestIds.remove(key);
    });
    return result;
  }
}
