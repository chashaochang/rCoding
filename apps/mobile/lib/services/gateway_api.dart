import 'dart:convert';

import 'package:http/http.dart' as http;

import '../l10n/app_text.dart';
import '../models/approval_request.dart';
import '../models/turn_file_undo.dart';
import '../models/approval_rule.dart';
import '../models/agent_preset_catalog.dart';
import '../models/agent_provider_config.dart';
import '../models/agent_timeline_item.dart';
import '../models/assistant_content_block.dart';
import '../models/auth_config.dart';
import '../models/board_pairing.dart';
import '../models/board_preferences.dart';
import '../models/claude_code_config.dart';
import '../models/codex_account_usage.dart';
import '../models/codex_provider_config.dart';
import '../models/codex_memory_settings.dart';
import '../models/codex_extension.dart';
import '../models/directory_entry.dart';
import '../models/diagnostics_info.dart';
import '../models/extension_center.dart';
import '../models/gateway_event.dart';
import '../models/gateway_update_status.dart';
import '../models/gateway_protocol_capabilities.dart';
import '../models/input_request.dart';
import '../models/importable_thread.dart';
import '../models/provider_quota_summary.dart';
import '../models/provider_usage.dart';
import '../models/pi_model_metadata.dart';
import '../models/remote_document.dart';
import '../models/remote_session.dart';
import '../models/runtime_model_catalog.dart';
import '../models/schedule_draft.dart';
import '../models/schedule_configuration.dart';
import '../models/session_attachment.dart';
import '../models/session_change.dart';
import '../models/session_file_link.dart';
import '../models/session_import_job.dart';
import '../models/session_page.dart';
import '../models/session_subagent_event_page.dart';
import '../models/session_subagent_snapshot.dart';
import '../models/session_summary.dart';
import '../models/session_type.dart';
import '../models/session_token_usage.dart';
import '../models/token_usage_dashboard.dart';
import '../models/workspace_file_reference.dart';
import '../models/workspace_roots.dart';
import '../models/workspace_git_status.dart';
import '../models/workspace_git_history.dart';
import 'gateway_api_exception.dart';
import 'gateway_connection_path_tracker.dart';
import 'gateway_connection_quality.dart';
import 'gateway_connection_resolver.dart';
import 'gateway_endpoint.dart';
import 'relay_e2ee_http_client.dart';
import 'session_file_background_transfer_service.dart';
import 'session_file_download_service.dart';

part 'gateway_api_schedule_configuration.dart';
part 'gateway_api_schedules.dart';
part 'gateway_api_subagent_stop.dart';
part 'gateway_api_usage_report.dart';

class SessionEventPage {
  const SessionEventPage({
    required this.events,
    required this.hasMore,
    required this.nextBefore,
    this.nextAfter,
    this.tokenUsage,
    this.turnFileCounts = const {},
    this.turnFileChanges = const {},
  });

  final List<GatewayEvent> events;
  final bool hasMore;
  final String? nextBefore;
  final String? nextAfter;
  final SessionTokenUsageModel? tokenUsage;
  final Map<String, int> turnFileCounts;
  final Map<String, SessionTurnFileChangesModel> turnFileChanges;
}

/// Gateway API 共用的 HTTP 客户端。
///
/// 顶层 `http.get` 等便捷函数每次都会新建并关闭一个 Client，无法复用 TCP/TLS 连接；
/// 共享客户端让同一 Gateway 的连续请求走 keep-alive。空闲连接 10 秒后关闭，
/// 降低手机切换网络后复用到失效连接的概率。
final http.Client _gatewayHttpClient = sharedRelayE2eeHttpClient;

class GatewayApi {
  const GatewayApi({
    this.providerId,
    this.resolver = const GatewayConnectionResolver(),
    this.connectionPathTracker,
    this.connectionQuality,
    this.sessionFileBackgroundTransfer =
        const SessionFileBackgroundTransferService(),
    Duration? requestTimeout,
    Duration? sessionStartupTimeout,
    this.sessionImportPollInterval = const Duration(milliseconds: 500),
  }) : requestTimeout = requestTimeout ?? const Duration(seconds: 12),
       sessionStartupTimeout =
           sessionStartupTimeout ??
           requestTimeout ??
           const Duration(seconds: 75);

  final String? providerId;

  // 返回独立绑定的 API，避免切换扩展来源时修改共享连接状态。
  GatewayApi forProvider(String? id) => id == null || id.isEmpty
      ? this
      : GatewayApi(
          providerId: id,
          resolver: resolver,
          connectionPathTracker: connectionPathTracker,
          connectionQuality: connectionQuality,
          sessionFileBackgroundTransfer: sessionFileBackgroundTransfer,
          requestTimeout: requestTimeout,
          sessionStartupTimeout: sessionStartupTimeout,
          sessionImportPollInterval: sessionImportPollInterval,
        );

  final GatewayConnectionResolver resolver;
  final GatewayConnectionPathTracker? connectionPathTracker;
  final GatewayConnectionQuality? connectionQuality;
  final SessionFileBackgroundTransferService sessionFileBackgroundTransfer;
  GatewayConnectionQuality get _quality =>
      connectionQuality ?? GatewayConnectionQuality.instance;
  final Duration requestTimeout;
  // Gateway 启动默认允许 60 秒，提交单独留出传输余量；普通读取不延长。
  // 显式通用超时继续作为启动超时的回退，兼容测试和调用方已有配置。
  final Duration sessionStartupTimeout;
  final Duration sessionImportPollInterval;
  static const int _maxSessionImportPollErrors = 10;

  GatewayConnectionPathTracker get _pathTracker =>
      connectionPathTracker ?? GatewayConnectionPathTracker.instance;

  Map<String, String> _headers(AuthConfig config) {
    return {
      'X-Rcodex-Provider-Id': ?providerId,
      'Authorization': 'Bearer ${config.token}',
      'Content-Type': 'application/json',
    };
  }

  Map<String, String> _authHeaders(AuthConfig config) {
    return {'Authorization': 'Bearer ${config.token}'};
  }

  Map<String, dynamic>? _tryDecodeJsonObject(String body) {
    final trimmed = body.trim();
    if (trimmed.isEmpty ||
        (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
      return null;
    }

    try {
      final decoded = jsonDecode(trimmed);
      return decoded is Map<String, dynamic> ? decoded : null;
    } catch (_) {
      return null;
    }
  }

  String _friendlyErrorMessage(http.Response response, String fallback) {
    final json = _tryDecodeJsonObject(response.body);
    final message = json?['message']?.toString();
    final errorCode = json?['error']?.toString();
    if (message != null && message.trim().isNotEmpty) {
      return message;
    }

    switch (errorCode) {
      case 'not_found':
        return AppText.current(
          '网关接口不存在，请检查网关地址只填写到域名或端口，不要带 /auth/login 等额外路径。',
        );
      case 'session_not_found':
        return AppText.current('会话不存在，可能已经被清理或重启后丢失。建议返回首页刷新后重新打开。');
      case 'approval_not_found':
        return AppText.current('授权请求不存在，可能已被处理或重置。建议先刷新当前会话状态。');
      case 'input_request_not_found':
        return AppText.current('选择项请求不存在，可能已被处理或重置。建议先刷新当前会话状态。');
      case 'schedule_draft_expired':
        return AppText.current('草稿已过期，请让助手重新生成。');
      case 'schedule_version_conflict':
        return AppText.current('任务已被修改，请重新生成操作草稿。');
      case 'schedule_draft_not_pending':
        return AppText.current('草稿状态已变化，请刷新后查看。');
      case 'schedule_provider_required':
      case 'schedule_provider_unavailable':
        return AppText.current('请选择可用的 Provider。');
      case 'schedule_model_required':
      case 'schedule_model_unavailable':
        return AppText.current('请选择该 Provider 下的可用模型。');
      case 'schedule_notification_channel_required':
      case 'schedule_notification_channel_unavailable':
      case 'schedule_notification_mode_conflict':
        return AppText.current('请检查通知渠道的连接和接收人，或选择仅在会话中显示。');
      case 'schedule_reasoning_effort_unsupported':
      case 'schedule_service_tier_unsupported':
        return AppText.current('模型能力已变化，请重新选择模型后保存。');
      case 'schedule_draft_token_invalid':
      case 'schedule_draft_token_required':
        return AppText.current('任务确认信息已失效，请刷新会话后重试。');
      case 'provider_in_use':
        return AppText.current('仍有可继续的会话正在使用这个 Provider，请先保留该配置。');
    }

    switch (response.statusCode) {
      case 401:
        return AppText.current('登录已失效，请重新登录后再试。');
      case 404:
        return AppText.current('请求的内容不存在，可能已经被删除或重启后丢失。建议返回上一页刷新。');
      case 409:
        return AppText.current('当前会话暂时不能继续操作，请先处理完正在进行的任务或等待本轮执行结束。');
      case 500:
        return AppText.current('网关内部出错，请稍后重试；如果持续出现，请重启网关服务后再试。');
      case 502:
      case 503:
      case 504:
        return AppText.current('网关暂时不可用，可能正在重启或连接异常。请稍后重试，或先确认远端服务已经启动。');
      default:
        return AppText.current(fallback);
    }
  }

  Future<T> _withResolvedConfig<T>(
    AuthConfig config,
    Future<T> Function(AuthConfig effectiveConfig) action, {
    bool retryPrimaryOnFailure = true,
    Duration? timeout,
  }) async {
    final AuthConfig effectiveConfig;
    try {
      effectiveConfig = await resolver.resolve(config);
    } catch (_) {
      _quality.recordTransportFailure(config);
      rethrow;
    }
    try {
      final result = await _performTrackedRequest(
        config,
        effectiveConfig,
        action,
        timeout,
      );
      _pathTracker.reportSuccess(original: config, effective: effectiveConfig);
      return result;
    } catch (_) {
      if (retryPrimaryOnFailure &&
          resolver.shouldRetryPrimary(config, effectiveConfig)) {
        final primaryConfig = resolver.primaryConfig(config);
        final result = await _performTrackedRequest(
          config,
          primaryConfig,
          action,
          timeout,
        );
        _pathTracker.reportSuccess(original: config, effective: primaryConfig);
        return result;
      }
      rethrow;
    }
  }

  Future<T> _performTrackedRequest<T>(
    AuthConfig original,
    AuthConfig effective,
    Future<T> Function(AuthConfig) action,
    Duration? timeout,
  ) async {
    final watch = Stopwatch()..start();
    try {
      final result = await _withRequestTimeout(
        action(effective),
        timeout: timeout,
      );
      if (result is http.BaseResponse) {
        final path = result.request?.url.path ?? '';
        final sample =
            result.request?.method == 'GET' &&
            [
              '/diagnostics',
              '/models',
              '/providers',
              '/protocol',
              '/filesystem/roots',
              '/sessions',
            ].any(path.endsWith);
        final body =
            result is http.Response &&
                result.statusCode >= 400 &&
                result.body.length <= 64 * 1024
            ? _tryDecodeJsonObject(result.body)
            : null;
        _quality.recordHttp(
          original,
          statusCode: result.statusCode,
          elapsed: watch.elapsed,
          sampleLatency: sample,
          code: body?['error'],
          requestId:
              result.headers['x-request-id'] ??
              body?['requestId'] ??
              body?['request_id'],
        );
      }
      return result;
    } catch (_) {
      _quality.recordTransportFailure(original);
      rethrow;
    } finally {
      watch.stop();
    }
  }

  GatewayApiException _responseException(
    http.Response response,
    String fallback,
  ) {
    final json = _tryDecodeJsonObject(response.body);
    final rawSession = json?['session'];
    RemoteSessionModel? session;
    if (rawSession is Map) {
      try {
        session = RemoteSessionModel.fromJson(
          rawSession.cast<String, dynamic>(),
        );
      } catch (_) {
        session = null;
      }
    }

    return GatewayApiException(
      message: _friendlyErrorMessage(response, fallback),
      statusCode: response.statusCode,
      code: json?['error']?.toString(),
      sessionId: json?['sessionId']?.toString(),
      busyReason: json?['busyReason']?.toString(),
      lastTurnId: json?['lastTurnId']?.toString(),
      session: session,
    );
  }

  Future<T> _withRequestTimeout<T>(Future<T> future, {Duration? timeout}) {
    return future.timeout(
      timeout ?? requestTimeout,
      onTimeout: () {
        throw Exception(AppText.current('网关响应超时，请稍后重试；如果持续出现，请重启网关服务。'));
      },
    );
  }

  Future<SessionPage> fetchSessionPage(
    AuthConfig config, {
    required SessionVisibility visibility,
    int limit = 50,
    String? cursor,
  }) async {
    final query = <String, String>{
      'limit': limit.toString(),
      'visibility': visibility.wireValue,
      if (cursor != null && cursor.trim().isNotEmpty) 'cursor': cursor.trim(),
    };
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions',
          queryParameters: query,
        ),
        headers: _headers(effectiveConfig),
      ),
    );

    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载会话失败'));
    }

    try {
      return SessionPage.fromPayload(jsonDecode(response.body));
    } catch (_) {
      throw Exception(AppText.current('网关返回了无法识别的会话列表数据。'));
    }
  }

  Future<GatewayProtocolCapabilitiesModel> fetchProtocolCapabilities(
    AuthConfig config,
  ) async {
    try {
      final response = await _withResolvedConfig(
        config,
        (effectiveConfig) => _gatewayHttpClient.get(
          GatewayEndpoint.buildHttpUri(effectiveConfig, '/protocol'),
          headers: _headers(effectiveConfig),
        ),
      );
      if (response.statusCode != 200) {
        return const GatewayProtocolCapabilitiesModel.unsupported();
      }
      final json = _tryDecodeJsonObject(response.body);
      if (json == null) {
        return const GatewayProtocolCapabilitiesModel.unsupported();
      }
      return GatewayProtocolCapabilitiesModel.fromJson(json);
    } catch (_) {
      // 协议探测不能阻断现有会话刷新；未知状态必须按不支持助手处理。
      return const GatewayProtocolCapabilitiesModel.unsupported();
    }
  }

  Future<TokenUsageDashboardModel> fetchTokenUsageDashboard(
    AuthConfig config,
    TokenUsagePeriod period,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/api/usage/summary',
          queryParameters: {'period': period.apiValue},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Token 用量失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 Token 用量数据。'));
    }
    return TokenUsageDashboardModel.fromJson(json);
  }

  Future<BoardPairingResult> createBoardPairing(
    AuthConfig config,
    BoardPairingPayload payload,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/boards/pairings'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'boardId': payload.boardId,
          'boardUrl': payload.boardUrl,
          if (payload.name != null) 'name': payload.name,
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '创建看板配对失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['token'] == null) {
      throw Exception(AppText.current('网关返回了无法识别的看板配对数据。'));
    }
    return BoardPairingResult.fromJson(json);
  }

  Future<BoardPreferencesModel> fetchBoardPreferences(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/boards/preferences'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载桌面看板设置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的桌面看板设置。'));
    }
    return BoardPreferencesModel.fromJson(json);
  }

  Future<BoardPreferencesModel> updateBoardPreferences(
    AuthConfig config, {
    required String weatherCity,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/boards/preferences'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'weatherCity': weatherCity.trim()}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '保存桌面看板设置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的桌面看板设置。'));
    }
    return BoardPreferencesModel.fromJson(json);
  }

  Future<void> configureBoardPairing({
    required BoardPairingPayload payload,
    required String gatewayUrl,
    required String boardToken,
  }) async {
    final boardUri = Uri.parse(
      payload.boardUrl,
    ).replace(path: '/pairing/configure');
    final response = await _gatewayHttpClient
        .post(
          boardUri,
          headers: const {'Content-Type': 'application/json'},
          body: jsonEncode({
            'gatewayUrl': gatewayUrl,
            'token': boardToken,
            'deviceName': payload.name ?? 'rCoding Board',
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode != 200) {
      throw Exception(
        '${AppText.current('写入看板配置失败：HTTP ')}${response.statusCode}',
      );
    }
  }

  Future<RemoteSessionModel> fetchSession(
    AuthConfig config,
    String sessionId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/sessions/$sessionId'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载会话详情失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的会话详情数据。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<InlineVisualizationDocumentModel> fetchInlineVisualization(
    AuthConfig config, {
    required String sessionId,
    required String relativePath,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/visualizations',
          queryParameters: {'path': relativePath},
        ),
        headers: _authHeaders(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载可视化预览失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final visualization = json?['visualization'];
    if (visualization is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的可视化内容。'));
    }
    final document = InlineVisualizationDocumentModel.fromJson(
      visualization.cast<String, dynamic>(),
    );
    if (document.html.isEmpty) {
      throw Exception(AppText.current('可视化内容为空。'));
    }
    return document;
  }

  Future<SessionSummaryModel> fetchSessionSummary(
    AuthConfig config,
    String sessionId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/summary',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载会话概览失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['summary'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的会话概览数据。'));
    }

    return SessionSummaryModel.fromJson(
      (json['summary'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SessionChangesSummaryModel> fetchSessionChanges(
    AuthConfig config,
    String sessionId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/changes',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载文件改动失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['changes'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的文件改动数据。'));
    }

    return SessionChangesSummaryModel.fromJson(
      (json['changes'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SessionFileDiffChunkModel> fetchSessionFileDiff(
    AuthConfig config,
    String sessionId, {
    required String path,
    int cursor = 0,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/changes/diff',
          queryParameters: {'path': path, 'cursor': cursor.toString()},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载文件 diff 失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['diff'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的文件 diff 数据。'));
    }

    return SessionFileDiffChunkModel.fromJson(
      (json['diff'] as Map).cast<String, dynamic>(),
    );
  }

  Future<Map<String, dynamic>> fetchHistoricalContent(
    AuthConfig config, String sessionId, String contentRef, int offset,
  ) async {
    final response = await _withResolvedConfig(config, (effectiveConfig) => _gatewayHttpClient.get(
      GatewayEndpoint.buildHttpUri(effectiveConfig,
        '/sessions/${Uri.encodeComponent(sessionId)}/content/${Uri.encodeComponent(contentRef)}',
        queryParameters: {'offset': '$offset', 'limit': '262144'}),
      headers: _headers(effectiveConfig),
    ));
    if (response.statusCode != 200) throw Exception(_friendlyErrorMessage(response, '加载失败'));
    final json = _tryDecodeJsonObject(response.body);
    if (json?['content'] is! Map) throw Exception(AppText.current('加载失败'));
    return (json!['content'] as Map).cast<String, dynamic>();
  }

  Future<RuntimeModelCatalogModel> fetchRuntimeModels(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/models'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载模型列表失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的模型列表数据。'));
    }

    return RuntimeModelCatalogModel.fromJson(json);
  }

  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/providers'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载 Agent Provider 失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final providers = json?['providers'];
    if (providers is! List) {
      throw GatewayProviderCatalogException(
        message: AppText.current('网关返回了无法识别的 Provider 数据。'),
      );
    }
    try {
      return providers
          .whereType<Map>()
          .map(
            (item) =>
                AgentProviderConfigModel.fromJson(item.cast<String, dynamic>()),
          )
          .take(maxAgentProviderConfigs)
          .toList(growable: false);
    } catch (error) {
      throw GatewayProviderCatalogException(
        message: AppText.current('网关返回了无法识别的 Provider 数据。'),
        cause: error,
      );
    }
  }

  Future<Map<String, dynamic>> _officialCodexAccountRequest(
    AuthConfig config,
    String providerId, {
    String? action,
    Map<String, dynamic>? body,
  }) async {
    final endpoint =
        '/providers/${Uri.encodeComponent(providerId)}/codex-account${action == null ? '' : '/$action'}';
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => action == null
          ? _gatewayHttpClient.get(
              GatewayEndpoint.buildHttpUri(effectiveConfig, endpoint),
              headers: _headers(effectiveConfig),
            )
          : _gatewayHttpClient.post(
              GatewayEndpoint.buildHttpUri(effectiveConfig, endpoint),
              headers: _headers(effectiveConfig),
              body: jsonEncode(body ?? const {}),
            ),
      retryPrimaryOnFailure: action == null,
      timeout: action == null ? requestTimeout : sessionStartupTimeout,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '官方账号操作失败');
    }
    return _tryDecodeJsonObject(response.body) ?? <String, dynamic>{};
  }

  Future<Map<String, dynamic>> fetchOfficialCodexAccount(
    AuthConfig config,
    String providerId,
  ) => _officialCodexAccountRequest(config, providerId);

  Future<Map<String, dynamic>> startOfficialCodexLogin(
    AuthConfig config,
    String providerId,
  ) => _officialCodexAccountRequest(config, providerId, action: 'login');

  Future<void> cancelOfficialCodexLogin(
    AuthConfig config,
    String providerId,
    String loginId,
  ) async {
    await _officialCodexAccountRequest(
      config,
      providerId,
      action: 'cancel',
      body: {'loginId': loginId},
    );
  }

  Future<void> logoutOfficialCodex(AuthConfig config, String providerId) async {
    await _officialCodexAccountRequest(config, providerId, action: 'logout');
  }

  Future<Map<String, dynamic>> _antigravityAccountRequest(
    AuthConfig config,
    String providerId, {
    String? action,
    bool forceRefresh = false,
    Map<String, dynamic>? body,
  }) async {
    final query = action == null && forceRefresh ? '?refresh=1' : '';
    final endpoint =
        '/providers/${Uri.encodeComponent(providerId)}/antigravity-account${action == null ? '' : '/$action'}$query';
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => action == null
          ? _gatewayHttpClient.get(
              GatewayEndpoint.buildHttpUri(effectiveConfig, endpoint),
              headers: _headers(effectiveConfig),
            )
          : _gatewayHttpClient.post(
              GatewayEndpoint.buildHttpUri(effectiveConfig, endpoint),
              headers: _headers(effectiveConfig),
              body: jsonEncode(body ?? const {}),
            ),
      retryPrimaryOnFailure: action == null,
      timeout: action == null ? requestTimeout : sessionStartupTimeout,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, 'Antigravity 账号操作失败');
    }
    return _tryDecodeJsonObject(response.body) ?? <String, dynamic>{};
  }

  Future<Map<String, dynamic>> fetchAntigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) => _antigravityAccountRequest(
    config,
    providerId,
    forceRefresh: forceRefresh,
  );

  Future<Map<String, dynamic>> startAntigravityLogin(
    AuthConfig config,
    String providerId,
  ) => _antigravityAccountRequest(config, providerId, action: 'login');

  Future<Map<String, dynamic>> submitAntigravityLoginCode(
    AuthConfig config,
    String providerId,
    String loginId,
    String code,
  ) => _antigravityAccountRequest(
    config,
    providerId,
    action: 'submit',
    body: {'loginId': loginId, 'code': code},
  );

  Future<void> cancelAntigravityLogin(
    AuthConfig config,
    String providerId, {
    String? loginId,
  }) async {
    await _antigravityAccountRequest(
      config,
      providerId,
      action: 'cancel',
      body: loginId == null ? const {} : {'loginId': loginId},
    );
  }

  Future<void> logoutAntigravityAccount(
    AuthConfig config,
    String providerId,
  ) async {
    await _antigravityAccountRequest(config, providerId, action: 'logout');
  }

  Future<Map<String, dynamic>> updateAntigravityAccountLabel(
    AuthConfig config,
    String providerId,
    String accountLabel,
  ) => _antigravityAccountRequest(
    config,
    providerId,
    action: 'label',
    body: {'accountLabel': accountLabel},
  );

  Future<AgentPresetCatalogModel> fetchAgentPresets(
    AuthConfig config,
    String providerId,
  ) async {
    final normalizedProviderId = providerId.trim();
    if (normalizedProviderId.isEmpty) {
      throw Exception(AppText.current('请选择 DeepSeek Harness Provider。'));
    }
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(normalizedProviderId)}/agent-presets',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载 Agent 模式失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 Agent 模式数据。'));
    }
    return AgentPresetCatalogModel.fromJson(json);
  }

  Future<Map<String, dynamic>> codexProviderImport(
    AuthConfig config, {
    String? toml,
    String? key,
    String? revision,
  }) async {
    final action = key == null ? 'preview' : 'confirm';
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/codex-import/$action',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'toml': ?toml,
          'key': ?key,
          'revision': ?revision,
        }),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != (key == null ? 200 : 201)) {
      throw _responseException(response, '导入 Provider 失败');
    }
    return _tryDecodeJsonObject(response.body) ??
        (throw const FormatException('无效的 Provider 响应'));
  }

  Future<AgentProviderConfigModel> createProvider(
    AuthConfig config,
    AgentProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/providers'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 201) {
      throw _responseException(response, '创建 Agent Provider 失败');
    }
    return _parseProviderConfigResponse(response.body);
  }

  Future<AgentProviderConfigModel> updateProvider(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(providerId)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson(includeType: false)),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '保存 Agent Provider 失败');
    }
    return _parseProviderConfigResponse(response.body);
  }

  Future<ProviderTestResultModel> testProvider(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(providerId)}/test',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson(includeType: false)),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '测试 Agent Provider 失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 Provider 测试结果。'));
    }
    return ProviderTestResultModel.fromJson(json);
  }

  Future<PiModelMetadata> fetchPiModelMetadata(
    AuthConfig config, {
    required String modelId,
    required String modelProvider,
    String? baseUrl,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/pi-agent/model-metadata',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'modelId': modelId,
          'modelProvider': modelProvider,
          'baseUrl': ?baseUrl,
        }),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '模型资料暂不可用，请稍后重试或手动填写。');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['recommendation'] is! Map) {
      throw Exception(AppText.current('模型资料暂不可用，请稍后重试或手动填写。'));
    }
    return PiModelMetadata.fromJson(json);
  }

  Future<AgentProviderConfigModel> refreshProviderModels(
    AuthConfig config,
    String providerId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(providerId)}/refresh-models',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '刷新 Provider 模型失败');
    }
    return _parseProviderConfigResponse(response.body);
  }

  Future<void> deleteProvider(AuthConfig config, String providerId) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(providerId)}',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除 Agent Provider 失败');
    }
  }

  AgentProviderConfigModel _parseProviderConfigResponse(String body) {
    final json = _tryDecodeJsonObject(body);
    final configJson = json?['config'];
    if (configJson is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的 Provider 数据。'));
    }
    return AgentProviderConfigModel.fromJson(
      configJson.cast<String, dynamic>(),
    );
  }

  Future<CodexProviderConfigModel?> fetchCodexProviderConfig(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/provider-config'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载模型 API 配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || (configJson != null && configJson is! Map)) {
      throw Exception(AppText.current('网关返回了无法识别的模型 API 配置。'));
    }

    return configJson == null
        ? null
        : CodexProviderConfigModel.fromJson(
            (configJson as Map).cast<String, dynamic>(),
          );
  }

  Future<CodexMemorySettingsModel> fetchCodexMemorySettings(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/memory'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载记忆设置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || configJson is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的记忆设置。'));
    }
    return CodexMemorySettingsModel.fromJson(
      configJson.cast<String, dynamic>(),
    );
  }

  Future<CodexAccountUsageModel> fetchCodexAccountUsage(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/account-usage',
          queryParameters: {if (refresh) 'refresh': 'true'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '读取 Codex 账号额度失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的账号额度信息。'));
    }
    return CodexAccountUsageModel.fromJson(json);
  }

  Future<ProviderUsageModel> fetchProviderUsage(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/provider/usage',
          queryParameters: {if (refresh) 'refresh': 'true'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '读取 Provider 额度失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 Provider 额度信息。'));
    }
    return ProviderUsageModel.fromJson(json);
  }

  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/usage-summary',
          queryParameters: {if (refresh) 'refresh': '1'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '读取模型额度失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的模型额度信息。'));
    }
    return ProviderQuotaSummaryModel.fromJson(json);
  }

  Future<CodexMemorySettingsModel> saveCodexMemorySettings(
    AuthConfig config,
    CodexMemorySettingsModel settings,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/memory'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(settings.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '保存记忆设置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || configJson is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的记忆设置。'));
    }
    return CodexMemorySettingsModel.fromJson(
      configJson.cast<String, dynamic>(),
    );
  }

  Future<void> resetCodexMemory(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/memory/reset'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '清空空间记忆失败'));
    }
  }

  Future<CodexProviderConfigTestResult> testCodexProviderConfig(
    AuthConfig config,
    CodexProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/provider-config/test',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '测试模型 API 连接失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的测试结果。'));
    }

    return CodexProviderConfigTestResult.fromJson(json);
  }

  Future<CodexProviderConfigModel> saveCodexProviderConfig(
    AuthConfig config,
    CodexProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/provider-config'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '保存模型 API 配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || configJson is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的模型 API 配置。'));
    }

    return CodexProviderConfigModel.fromJson(
      configJson.cast<String, dynamic>(),
    );
  }

  Future<CodexProviderConfigModel?> refreshCodexProviderModels(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/provider-config/refresh-models',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '刷新模型列表失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || (configJson != null && configJson is! Map)) {
      throw Exception(AppText.current('网关返回了无法识别的模型 API 配置。'));
    }

    return configJson == null
        ? null
        : CodexProviderConfigModel.fromJson(
            (configJson as Map).cast<String, dynamic>(),
          );
  }

  Future<ClaudeCodeConfigModel?> fetchClaudeCodeConfig(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/claude-code/config'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Claude Code 配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || (configJson != null && configJson is! Map)) {
      throw Exception(AppText.current('网关返回了无法识别的 Claude Code 配置。'));
    }

    return configJson == null
        ? null
        : ClaudeCodeConfigModel.fromJson(
            (configJson as Map).cast<String, dynamic>(),
          );
  }

  Future<ClaudeCodeConfigTestResult> testClaudeCodeConfig(
    AuthConfig config,
    ClaudeCodeConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/claude-code/config/test',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '测试 Claude Code 连接失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的测试结果。'));
    }

    return ClaudeCodeConfigTestResult.fromJson(json);
  }

  Future<ClaudeCodeConfigModel> saveClaudeCodeConfig(
    AuthConfig config,
    ClaudeCodeConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/claude-code/config'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '保存 Claude Code 配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || configJson is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的 Claude Code 配置。'));
    }

    return ClaudeCodeConfigModel.fromJson(configJson.cast<String, dynamic>());
  }

  Future<WorkspaceRootsModel> fetchWorkspaceRoots(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/filesystem/roots'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      return _fetchWorkspaceRootsFromDiagnostics(config);
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      return _fetchWorkspaceRootsFromDiagnostics(config);
    }

    return WorkspaceRootsModel.fromJson(json);
  }

  Future<WorkspaceRootsModel> _fetchWorkspaceRootsFromDiagnostics(
    AuthConfig config,
  ) async {
    final diagnostics = await fetchDiagnostics(config);
    if (diagnostics.allowedFilesystemRoots.isEmpty) {
      return WorkspaceRootsModel.fallback();
    }
    return WorkspaceRootsModel.fromRoots(diagnostics.allowedFilesystemRoots);
  }

  Future<RemoteSessionModel> createSession(
    AuthConfig config, {
    required SessionType sessionType,
    String? workspacePath,
    required String prompt,
    String? title,
    String provider = 'codex',
    String? providerConfigId,
    String? agentPreset,
    String? model,
    String? reasoningEffort,
    String? serviceTier,
    String? permissionMode,
  }) async {
    final assistant = sessionType == SessionType.assistant;
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/sessions'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'sessionType': sessionType.wireValue,
          if (!assistant) 'workspacePath': workspacePath?.trim() ?? '',
          'prompt': prompt,
          'title': title,
          'provider': assistant ? 'codex' : provider,
          if (providerConfigId?.trim().isNotEmpty == true)
            'providerConfigId': providerConfigId!.trim(),
          if (!assistant && agentPreset?.trim().isNotEmpty == true)
            'agentPreset': agentPreset!.trim(),
          if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
          if (reasoningEffort != null && reasoningEffort.trim().isNotEmpty)
            'reasoningEffort': reasoningEffort.trim(),
          'serviceTier': serviceTier == 'fast' ? 'fast' : null,
          if (!assistant &&
              permissionMode != null &&
              permissionMode.trim().isNotEmpty)
            'permissionMode': permissionMode.trim(),
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: sessionStartupTimeout,
    );
    if (response.statusCode != 201) {
      throw _responseException(response, '创建会话失败');
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的会话创建结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<List<ExtensionSourceModel>> fetchExtensionSources(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/extensions/sources'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载扩展来源失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的扩展来源。'));
    }
    return ((json['sources'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) => ExtensionSourceModel.fromJson(item.cast<String, dynamic>()),
        )
        .where((item) => item.sourceId.isNotEmpty)
        .toList(growable: false);
  }

  Future<RuntimeExtensionListModel> fetchRuntimeExtensions(
    AuthConfig config, {
    required String sourceId,
    required String category,
    String? workspacePath,
    bool refresh = false,
  }) async {
    final query = <String, String>{
      if (workspacePath != null && workspacePath.trim().isNotEmpty)
        'cwd': workspacePath.trim(),
      if (refresh) 'refresh': 'true',
    };
    final response = await _withResolvedConfig(config, (effectiveConfig) {
      return _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUriFromSegments(effectiveConfig, [
          'extensions',
          'sources',
          sourceId,
          category,
        ], queryParameters: query.isEmpty ? null : query),
        headers: _headers(effectiveConfig),
      );
    });
    if (response.statusCode != 200) {
      throw _responseException(response, '加载运行时扩展失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的扩展列表。'));
    }
    return RuntimeExtensionListModel.fromJson(json);
  }

  Future<CodexExtensionListModel<CodexSkillModel>> fetchCodexSkills(
    AuthConfig config, {
    required String workspacePath,
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/skills',
          queryParameters: {
            'cwd': workspacePath,
            if (refresh) 'refresh': 'true',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Codex Skills 失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 Skill 列表。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexSkillModel.fromJson);
  }

  Future<CodexSkillModel> setCodexSkillEnabled(
    AuthConfig config, {
    required String skillId,
    required String workspacePath,
    required bool enabled,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/skills/${Uri.encodeComponent(skillId)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'cwd': workspacePath, 'enabled': enabled}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '更新 Skill 状态失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['skill'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的 Skill 状态。'));
    }
    return CodexSkillModel.fromJson(
      (json['skill'] as Map).cast<String, dynamic>(),
    );
  }

  Future<CodexExtensionListModel<CodexPluginModel>> fetchCodexPlugins(
    AuthConfig config, {
    String? workspacePath,
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/plugins',
          queryParameters: {
            if (workspacePath != null && workspacePath.trim().isNotEmpty)
              'cwd': workspacePath.trim(),
            if (refresh) 'refresh': 'true',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Codex 插件失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的插件列表。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexPluginModel.fromJson);
  }

  Future<CodexPluginDetailModel> fetchCodexPluginDetail(
    AuthConfig config,
    String pluginId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/plugins/${Uri.encodeComponent(pluginId)}',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载插件详情失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['plugin'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的插件详情。'));
    }
    return CodexPluginDetailModel.fromJson(
      (json['plugin'] as Map).cast<String, dynamic>(),
    );
  }

  Future<CodexPluginInstallResultModel> installCodexPlugin(
    AuthConfig config,
    String pluginId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/plugins/install',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'pluginId': pluginId}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '安装插件失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的插件安装结果。'));
    }
    return CodexPluginInstallResultModel.fromJson(json);
  }

  Future<void> uninstallCodexPlugin(
    AuthConfig config, {
    required String pluginId,
    required String confirmation,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/plugins/${Uri.encodeComponent(pluginId)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'confirmation': confirmation}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '卸载插件失败'));
    }
  }

  Future<CodexExtensionListModel<CodexMcpServerModel>> fetchCodexMcpServers(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/mcp-servers',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 MCP 状态失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 MCP 状态。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexMcpServerModel.fromJson);
  }

  Future<CodexExtensionListModel<CodexMcpServerModel>> refreshCodexMcpServers(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/mcp-servers/refresh',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '刷新 MCP 状态失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 MCP 状态。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexMcpServerModel.fromJson);
  }

  Future<CodexExtensionListModel<CodexAppModel>> fetchCodexApps(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/apps',
          queryParameters: {if (refresh) 'refresh': 'true'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Codex Apps 失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 App 列表。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexAppModel.fromJson);
  }

  Future<CodexExtensionListModel<CodexHookModel>> fetchCodexHooks(
    AuthConfig config, {
    required String workspacePath,
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/hooks',
          queryParameters: {
            'cwd': workspacePath,
            if (refresh) 'refresh': 'true',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Codex Hooks 失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的 Hooks 列表。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexHookModel.fromJson);
  }

  Future<String> startCodexMcpOauth(
    AuthConfig config,
    String serverName,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/mcp-servers/${Uri.encodeComponent(serverName)}/oauth',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '创建 MCP 授权失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    final url = json?['authorizationUrl']?.toString().trim() ?? '';
    if (url.isEmpty) {
      throw Exception(AppText.current('网关没有返回 MCP 授权地址。'));
    }
    return url;
  }

  Future<List<ApprovalRuleModel>> fetchApprovalRules(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/approval-rules'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载自动授权规则失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的自动授权规则数据。'));
    }

    return ((json['rules'] as List?) ?? const [])
        .map(
          (item) =>
              ApprovalRuleModel.fromJson((item as Map).cast<String, dynamic>()),
        )
        .toList();
  }

  Future<GatewayUpdateInfoModel> fetchGatewayUpdateInfo(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/diagnostics'),
        headers: {..._headers(effective), 'Cache-Control': 'no-cache'},
      ),
    );
    if (response.statusCode != 200) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        message: response.statusCode == 401
            ? '登录已失效，请重新登录后再试。'
            : '无法获取可用更新，请稍后重新检查。',
      );
    }
    // 只解码更新字段，旧 Gateway 缺少新版 Provider 诊断时仍可更新。
    final update = _tryDecodeJsonObject(response.body)?['gatewayUpdate'];
    if (update is! Map<String, dynamic>) {
      throw const FormatException('Invalid Gateway update manifest');
    }
    return GatewayUpdateInfoModel.fromJson(update);
  }

  Future<GatewayUpdateStatus> fetchGatewayUpdateStatus(AuthConfig config) =>
      _gatewayUpdateRequest(config);

  Future<GatewayUpdateStatus> downloadGatewayUpdate(AuthConfig config) =>
      _gatewayUpdateRequest(config, action: 'download');

  Future<GatewayUpdateStatus> restartGatewayUpdate(AuthConfig config) =>
      _gatewayUpdateRequest(config, action: 'restart');

  Future<GatewayUpdateStatus> _gatewayUpdateRequest(
    AuthConfig config, {
    String? action,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) {
        final uri = GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/gateway-update${action == null ? '' : '/$action'}',
        );
        final headers = {..._headers(effective), 'Cache-Control': 'no-cache'};
        return action == null
            ? _gatewayHttpClient.get(uri, headers: headers)
            : _gatewayHttpClient.post(uri, headers: headers, body: '{}');
      },
      // 重启可能让响应丢失；写请求只发一次，随后通过只读状态回查。
      retryPrimaryOnFailure: action == null,
    );
    final body = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 && response.statusCode != 202) {
      final code = body?['error'] is String ? body!['error'] as String : '';
      final message = switch (response.statusCode) {
        401 => '登录已失效，请重新登录后再试。',
        404 => '此 Gateway 暂不支持应用内更新，请先在部署设备上升级。',
        409 =>
          code == 'gateway_update_unsupported'
              ? '此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。'
              : 'Gateway 更新状态已变化，请重新检查。',
        _ => '无法确认操作结果，请检查连接后重新查询。',
      };
      throw GatewayApiException(
        message: message,
        statusCode: response.statusCode,
        code: code,
      );
    }
    final status = body?['status'];
    if (status is! Map<String, dynamic>) {
      throw const FormatException('Invalid Gateway update response');
    }
    return GatewayUpdateStatus.fromJson(status);
  }

  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/diagnostics'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载诊断信息失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的诊断信息。'));
    }

    try {
      return DiagnosticsInfoModel.fromJson(json);
    } on FormatException {
      throw Exception(AppText.current('网关返回了无法识别的诊断信息。'));
    }
  }

  Future<void> deleteApprovalRule(AuthConfig config, String ruleId) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/approval-rules/$ruleId',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '删除自动授权规则失败'));
    }
  }

  Future<RemoteDocumentModel> fetchRenderedDocument(
    AuthConfig config, {
    required String url,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/documents/render'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'url': url}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载文档失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['document'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的文档内容。'));
    }

    return RemoteDocumentModel.fromJson(
      (json['document'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteDocumentModel> fetchWorkspaceFile(
    AuthConfig config, {
    required String workspacePath,
    required String path,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/read',
          queryParameters: {'workspacePath': workspacePath, 'path': path},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载工作区文件失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['document'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的工作区文件内容。'));
    }

    return RemoteDocumentModel.fromJson(
      (json['document'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SessionFileLinkModel> resolveSessionFileLink(
    AuthConfig config, {
    required String sessionId,
    required String href,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/files/resolve',
          queryParameters: {'href': href},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '无法打开该文件链接'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['file'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的文件链接信息。'));
    }
    final file = SessionFileLinkModel.fromJson(
      (json['file'] as Map).cast<String, dynamic>(),
    );
    if (file.relativePath.isEmpty) {
      throw Exception(AppText.current('网关返回的文件路径为空。'));
    }
    return file;
  }

  Future<RemoteDocumentModel> fetchSessionTextFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/files/content',
          queryParameters: {'path': path},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode == 413 || response.statusCode == 422) {
      throw SessionFilePreviewUnavailableException(
        _friendlyErrorMessage(response, '该文件无法作为文本预览。'),
      );
    }
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载文件内容失败'));
    }
    final normalizedPath = path.replaceAll('\\', '/');
    return RemoteDocumentModel(
      title: normalizedPath.split('/').last,
      markdown: utf8.decode(response.bodyBytes),
      sourceUrl: 'workspace://$normalizedPath',
    );
  }

  Future<DownloadedSessionFile> downloadSessionFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) async {
    final effective = await resolver.resolve(config);
    final connections = <AuthConfig>[effective];
    if (resolver.shouldRetryPrimary(config, effective)) {
      connections.add(resolver.primaryConfig(config));
    }
    var transportFailureRecorded = false;
    void recordTransportFailure(int _, Object error) {
      if (transportFailureRecorded) return;
      transportFailureRecorded = true;
      _quality.recordTransportFailure(config);
    }

    final fileName = path.replaceAll('\\', '/').split('/').last;
    final backgroundLease = await sessionFileBackgroundTransfer.acquire(
      fileName: fileName,
    );
    var outcome = SessionFileDownloadOutcome.failed;
    try {
      // 下载只限制每个连接的无进展时间；分段失败会保留已写入区间并切换线路续传。
      final artifact = await const SessionFileDownloadService().download(
        uri: GatewayEndpoint.buildHttpUri(
          connections.first,
          '/sessions/$sessionId/files/download',
          queryParameters: {'path': path},
        ),
        headers: _authHeaders(connections.first),
        fallbackSources: [
          for (final connection in connections.skip(1))
            SessionFileDownloadSource(
              uri: GatewayEndpoint.buildHttpUri(
                connection,
                '/sessions/$sessionId/files/download',
                queryParameters: {'path': path},
              ),
              headers: _authHeaders(connection),
            ),
        ],
        fileName: fileName,
        errorMessage: (response) =>
            AppText.current(_friendlyErrorMessage(response, '下载文件失败')),
        cancellation: cancellation,
        onProgress: (received, total) {
          backgroundLease.updateProgress(received, total);
          onProgress?.call(received, total);
        },
        onSourceFailure: recordTransportFailure,
      );
      final usedIndex = artifact.sourceIndex < connections.length
          ? artifact.sourceIndex
          : connections.length - 1;
      final usedConnection = connections[usedIndex];
      _pathTracker.reportSuccess(original: config, effective: usedConnection);
      outcome = SessionFileDownloadOutcome.completed;
      return artifact;
    } catch (error) {
      if (error is SessionFileDownloadCancelled) {
        outcome = SessionFileDownloadOutcome.cancelled;
        rethrow;
      }
      if (!transportFailureRecorded) {
        _quality.recordTransportFailure(config);
      }
      rethrow;
    } finally {
      await backgroundLease.release(outcome: outcome);
    }
  }

  Future<ImportableThreadsPayload> fetchImportableThreads(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/importable-threads'),
        headers: {..._headers(effectiveConfig), 'X-Rcodex-Import-View': 'groups'},
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载可导入会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的可导入会话数据。'));
    }

    return ImportableThreadsPayload.fromJson(json);
  }

  Future<RemoteSessionModel> importSession(
    AuthConfig config, {
    required String threadId,
    String provider = 'codex',
    String? title,
    void Function(SessionImportJobModel job)? onProgress,
  }) async {
    // 导入任务存在于创建它的 Gateway 内存中，创建后固定使用同一地址轮询，
    // 避免 LAN/公网地址指向不同实例时查询不到任务。
    final effectiveConfig = await resolver.resolve(config);
    final response = await _withRequestTimeout(
      _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/sessions/import'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'threadId': threadId,
          'provider': provider,
          'title': title,
          'async': true,
        }),
      ),
    );
    _pathTracker.reportSuccess(original: config, effective: effectiveConfig);
    if (response.statusCode != 200 && response.statusCode != 202) {
      throw Exception(_friendlyErrorMessage(response, '导入已有会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的导入结果。'));
    }

    final immediateSession = json['session'];
    if (immediateSession is Map) {
      return RemoteSessionModel.fromJson(
        immediateSession.cast<String, dynamic>(),
      );
    }

    final rawJob = json['job'];
    if (rawJob is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的导入结果。'));
    }
    var job = SessionImportJobModel.fromJson(rawJob.cast<String, dynamic>());
    if (job.id.isEmpty) {
      throw Exception(AppText.current('网关返回了无法识别的导入结果。'));
    }
    onProgress?.call(job);

    var consecutiveErrors = 0;
    while (!job.isTerminal) {
      if (sessionImportPollInterval > Duration.zero) {
        await Future<void>.delayed(sessionImportPollInterval);
      }
      try {
        final pollResponse = await _withRequestTimeout(
          _gatewayHttpClient.get(
            GatewayEndpoint.buildHttpUri(
              effectiveConfig,
              '/sessions/import/jobs/${Uri.encodeComponent(job.id)}',
            ),
            headers: _headers(effectiveConfig),
          ),
        );
        if (pollResponse.statusCode != 200) {
          throw Exception(_friendlyErrorMessage(pollResponse, '加载会话导入进度失败'));
        }
        final pollJson = _tryDecodeJsonObject(pollResponse.body);
        final nextJob = pollJson?['job'];
        if (nextJob is! Map) {
          throw Exception(AppText.current('网关返回了无法识别的导入进度。'));
        }
        job = SessionImportJobModel.fromJson(nextJob.cast<String, dynamic>());
        consecutiveErrors = 0;
        onProgress?.call(job);
      } catch (error) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= _maxSessionImportPollErrors) {
          rethrow;
        }
      }
    }

    if (job.isFailed) {
      throw Exception(
        (job.error?.trim().isNotEmpty ?? false)
            ? job.error!.trim()
            : AppText.current('导入已有会话失败'),
      );
    }
    if (job.session == null) {
      throw Exception(AppText.current('网关返回了无法识别的导入结果。'));
    }
    return job.session!;
  }

  Future<List<ApprovalRequestModel>> fetchApprovals(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/approvals',
          queryParameters: {if (pendingOnly) 'status': 'pending'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载审批失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的审批数据。'));
    }

    return ((json['approvals'] as List?) ?? const [])
        .map(
          (item) => ApprovalRequestModel.fromJson(
            (item as Map).cast<String, dynamic>(),
          ),
        )
        .toList();
  }

  Future<ScheduleDraftModel> resolveScheduleDraft(
    AuthConfig config, {
    required ScheduleDraftModel draft,
    required bool confirm,
  }) async {
    final confirmationToken = draft.confirmationToken?.trim() ?? '';
    if (draft.id.isEmpty ||
        draft.sourceSessionId.isEmpty ||
        confirmationToken.isEmpty) {
      throw Exception(AppText.current('任务确认信息已失效，请刷新会话后重试。'));
    }
    final action = confirm ? 'confirm' : 'cancel';
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/schedule-drafts/${draft.id}/$action',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'sourceSessionId': draft.sourceSessionId,
          'confirmationToken': confirmationToken,
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, confirm ? '确认定时任务失败' : '取消定时任务失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final draftJson = (json?['draft'] as Map?)?.cast<String, dynamic>();
    if (draftJson == null) {
      throw Exception(AppText.current('网关返回了无法识别的任务草稿结果。'));
    }
    return ScheduleDraftModel.fromJson({
      ...draftJson,
      'id': draftJson['id'] ?? draft.id,
      'operation': draftJson['operation'] ?? draft.operation,
      'sourceSessionId': draftJson['sourceSessionId'] ?? draft.sourceSessionId,
      'createdAt': draftJson['createdAt'] ?? draft.createdAt,
      'expiresAt': draftJson['expiresAt'] ?? draft.expiresAt,
      'input': draftJson['input'] ?? draft.input?.toJson(),
    });
  }

  Future<List<ScheduleDraftModel>> fetchPendingScheduleDrafts(
    AuthConfig config,
    String sessionId, {
    int limit = 20,
  }) async {
    final effectiveLimit = limit.clamp(1, 20);
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/schedule-drafts',
          queryParameters: {
            'status': 'pending',
            'limit': effectiveLimit.toString(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载待确认定时任务失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的任务草稿数据。'));
    }
    return ((json['drafts'] as List?) ?? const [])
        .take(effectiveLimit)
        .map(
          (item) => ScheduleDraftModel.fromJson(
            (item as Map).cast<String, dynamic>(),
          ),
        )
        .where((draft) => draft.id.isNotEmpty && draft.canResolve)
        .toList(growable: false);
  }

  Future<String?> fetchScheduleRunSessionId(
    AuthConfig config,
    String runId,
  ) async {
    final normalizedRunId = runId.trim();
    if (normalizedRunId.isEmpty) return null;
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/schedule-runs/$normalizedRunId',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载定时任务执行会话失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final run = (json?['run'] as Map?)?.cast<String, dynamic>();
    final sessionId = run?['sessionId']?.toString().trim() ?? '';
    return sessionId.isEmpty ? null : sessionId;
  }

  Future<List<GatewayEvent>> fetchSessionEvents(
    AuthConfig config,
    String sessionId, {
    bool? includeRaw,
    int limit = 1200,
    String? before,
    String? after,
  }) async {
    final page = await fetchSessionEventPage(
      config,
      sessionId,
      includeRaw: includeRaw,
      limit: limit,
      before: before,
      after: after,
    );
    return page.events;
  }

  Future<SessionEventPage> fetchSessionEventPage(
    AuthConfig config,
    String sessionId, {
    bool? includeRaw,
    int limit = 1200,
    String? before,
    String? after,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/events',
          queryParameters: {
            if (includeRaw != null) 'includeRaw': includeRaw.toString(),
            'limit': limit.toString(),
            if (before != null && before.trim().isNotEmpty)
              'before': before.trim(),
            if (after != null && after.trim().isNotEmpty) 'after': after.trim(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载会话事件失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的会话事件数据。'));
    }

    final events = ((json['events'] as List?) ?? const []).map((item) {
      final entry = (item as Map).cast<String, dynamic>();
      return GatewayEvent.fromJson(
        (entry['message'] as Map).cast<String, dynamic>(),
      );
    }).toList();
    final turnFileCounts = <String, int>{};
    final rawTurnFileCounts = json['turnFileCounts'];
    if (rawTurnFileCounts is Map) {
      for (final entry in rawTurnFileCounts.entries) {
        final turnId = entry.key.toString().trim();
        final count = _nonNegativeInt(entry.value);
        if (turnId.isNotEmpty && count != null) {
          turnFileCounts[turnId] = count;
        }
      }
    }
    final turnFileChanges = <String, SessionTurnFileChangesModel>{};
    final rawTurnFileChanges = json['turnFileChanges'];
    if (rawTurnFileChanges is Map) {
      for (final entry in rawTurnFileChanges.entries) {
        final turnId = entry.key.toString().trim();
        final value = entry.value;
        if (turnId.isEmpty || value is! Map) {
          continue;
        }
        turnFileChanges[turnId] = SessionTurnFileChangesModel.fromJson(
          value.cast<String, dynamic>(),
        );
      }
    }
    return SessionEventPage(
      events: events,
      hasMore: json['hasMore'] == true,
      nextBefore: json['nextBefore'] as String?,
      nextAfter: json['nextAfter'] as String?,
      tokenUsage: SessionTokenUsageModel.fromJsonObject(json['tokenUsage']),
      turnFileCounts: Map.unmodifiable(turnFileCounts),
      turnFileChanges: Map.unmodifiable(turnFileChanges),
    );
  }

  /// 获取会话的 Agent Timeline（Claude Code 等 Provider 的结构化内容）。
  Future<AgentTimelinePage> fetchSessionTimeline(
    AuthConfig config,
    String sessionId, {
    int limit = 200,
    String? cursor,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/timeline',
          queryParameters: {
            'limit': limit.toString(),
            if (cursor != null && cursor.trim().isNotEmpty)
              'cursor': cursor.trim(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载会话时间线失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的会话时间线数据。'));
    }
    return AgentTimelinePage.fromJson(json);
  }

  Future<SessionSubagentEventPage> fetchSessionSubagentEventPage(
    AuthConfig config, {
    required String sessionId,
    required String threadId,
    int limit = 120,
    String? before,
    String? after,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/subagents/$threadId/events',
          queryParameters: {
            'limit': limit.toString(),
            if (before != null && before.trim().isNotEmpty)
              'before': before.trim(),
            if (after != null && after.trim().isNotEmpty) 'after': after.trim(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载子 Agent 记录失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final agentJson = (json?['agent'] as Map?)?.cast<String, dynamic>();
    if (json == null || agentJson == null) {
      throw Exception(AppText.current('网关返回了无法识别的子 Agent 数据。'));
    }
    final events = ((json['events'] as List?) ?? const [])
        .map((item) {
          final entry = (item as Map).cast<String, dynamic>();
          return GatewayEvent.fromJson(
            (entry['message'] as Map).cast<String, dynamic>(),
          );
        })
        .toList(growable: false);
    return SessionSubagentEventPage(
      agent: SessionSubagentModel.fromJson(
        agentJson,
        fallbackUpdatedAt: DateTime.now().toUtc().toIso8601String(),
      ),
      events: events,
      hasMore: json['hasMore'] == true,
      nextBefore: json['nextBefore'] as String?,
      nextAfter: json['nextAfter'] as String?,
    );
  }

  Future<ApprovalRequestModel> resolveApproval(
    AuthConfig config, {
    required String sessionId,
    required String approvalId,
    required String decision,
    String? note,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/approvals/$approvalId/resolve',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'decision': decision, 'note': note}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '提交审批失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的审批结果。'));
    }

    return ApprovalRequestModel.fromJson(
      (json['approval'] as Map).cast<String, dynamic>(),
    );
  }

  Future<List<InputRequestModel>> fetchInputRequests(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/input-requests',
          // 取最近状态以校准丢失的提交回包；历史题目仍随消息分页读取。
          queryParameters: {
            if (pendingOnly) 'status': 'pending',
            'limit': '128',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载选择项失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的选择项数据。'));
    }

    return ((json['requests'] as List?) ?? const [])
        .map(
          (item) =>
              InputRequestModel.fromJson((item as Map).cast<String, dynamic>()),
        )
        .toList();
  }

  Future<RemoteSessionModel> continueSession(
    AuthConfig config, {
    required String sessionId,
    required String prompt,
    List<SessionAttachmentModel> attachments = const [],
    List<WorkspaceFileReferenceModel> workspaceFileRefs = const [],
    String? model,
    String? reasoningEffort,
    String? serviceTier,
    String? permissionMode,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/turns',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'prompt': prompt,
          if (attachments.isNotEmpty)
            'attachments': attachments.map((item) => item.toJson()).toList(),
          if (workspaceFileRefs.isNotEmpty)
            'workspaceFileRefs': workspaceFileRefs
                .map((item) => item.toJson())
                .toList(),
          if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
          if (reasoningEffort != null && reasoningEffort.trim().isNotEmpty)
            'reasoningEffort': reasoningEffort.trim(),
          'serviceTier': serviceTier == 'fast' ? 'fast' : null,
          if (permissionMode != null && permissionMode.trim().isNotEmpty)
            'permissionMode': permissionMode.trim(),
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: sessionStartupTimeout,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '继续会话失败');
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的继续会话结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<TurnFileUndoPreview> fetchTurnFileUndo(
    AuthConfig config, {
    required String sessionId,
    required String turnId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/sessions/${Uri.encodeComponent(sessionId)}/turns/${Uri.encodeComponent(turnId)}/file-undo',
        ),
        headers: _headers(effective),
      ),
    );
    return _decodeTurnFileUndo(response);
  }

  Future<TurnFileUndoPreview> executeTurnFileUndo(
    AuthConfig config, {
    required String sessionId,
    required String turnId,
    required TurnFileUndoRequest request,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/sessions/${Uri.encodeComponent(sessionId)}/turns/${Uri.encodeComponent(turnId)}/file-undo',
        ),
        headers: _headers(effective),
        body: jsonEncode(request.toJson()),
      ),
      retryPrimaryOnFailure: false,
      timeout: sessionStartupTimeout,
    );
    return _decodeTurnFileUndo(response);
  }

  TurnFileUndoPreview _decodeTurnFileUndo(http.Response response) {
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404 &&
        !['record_missing', 'session_not_found'].contains(json?['error'])) {
      throw GatewayApiException(
        statusCode: 404,
        code: 'undo_gateway_upgrade_required',
        message: AppText.current('当前网关暂不支持按轮撤销，请升级网关后重试。'),
      );
    }
    if (response.statusCode != 200) {
      throw _responseException(response, '文件操作失败，请重新检查后重试。');
    }
    if (json == null) {
      throw FormatException(AppText.current('网关返回了无法识别的文件操作结果。'));
    }
    return TurnFileUndoPreview.fromJson(json);
  }

  Future<RemoteSessionModel> branchSession(
    AuthConfig config, {
    required String sessionId,
    required String requestId,
    String? lastTurnId,
    String? targetProviderConfigId,
    String? model,
    bool useExcerpt = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/branch',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'requestId': requestId,
          'lastTurnId': ?lastTurnId,
          'targetProviderConfigId': ?targetProviderConfigId,
          'model': ?model,
          if (useExcerpt) 'useExcerpt': true,
        }),
      ),
      // 用户重试复用 requestId；不要在网络切换中自动新建第二条聊天。
      retryPrimaryOnFailure: false,
      timeout: targetProviderConfigId == null
          ? sessionStartupTimeout
          : sessionStartupTimeout + const Duration(seconds: 60),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404 && json?['error'] != 'session_not_found') {
      throw GatewayApiException(
        statusCode: 404,
        code: 'branch_gateway_upgrade_required',
        message: AppText.current('当前网关暂不支持分支到新聊天，请升级网关后重试。'),
      );
    }
    if (response.statusCode != 201) {
      throw _responseException(response, '创建分支失败');
    }
    if (json?['session'] is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的新会话结果。'));
    }
    return RemoteSessionModel.fromJson(
      (json!['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> forkSession(
    AuthConfig config, {
    required String sessionId,
    String? prompt,
    String? title,
    String? model,
    String? reasoningEffort,
    bool clearReasoningEffort = false,
    String? serviceTier,
    String? permissionMode,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/fork',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          if (prompt != null && prompt.trim().isNotEmpty)
            'prompt': prompt.trim(),
          if (title != null && title.trim().isNotEmpty) 'title': title.trim(),
          if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
          if (reasoningEffort != null && reasoningEffort.trim().isNotEmpty)
            'reasoningEffort': reasoningEffort.trim(),
          if (clearReasoningEffort && reasoningEffort == null)
            'reasoningEffort': null,
          'serviceTier': serviceTier == 'fast' ? 'fast' : null,
          if (permissionMode != null && permissionMode.trim().isNotEmpty)
            'permissionMode': permissionMode.trim(),
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: sessionStartupTimeout,
    );
    if (response.statusCode != 201) {
      throw _responseException(response, '新建延续会话失败');
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的新会话结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> updateSessionRuntimeConfig(
    AuthConfig config, {
    required String sessionId,
    String? model,
    String? reasoningEffort,
    String? serviceTier,
    String? permissionMode,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/runtime-config',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
          'reasoningEffort': reasoningEffort?.trim().isNotEmpty == true
              ? reasoningEffort!.trim()
              : null,
          'serviceTier': serviceTier == 'fast' ? 'fast' : null,
          if (permissionMode != null && permissionMode.trim().isNotEmpty)
            'permissionMode': permissionMode.trim(),
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '更新会话运行配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的会话配置结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> updateSessionMemoryMode(
    AuthConfig config, {
    required String sessionId,
    required bool enabled,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/memory-mode',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'mode': enabled ? 'enabled' : 'disabled'}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '更新会话记忆设置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final sessionJson = json?['session'];
    if (json == null || sessionJson is! Map) {
      throw Exception(AppText.current('网关返回了无法识别的会话记忆设置。'));
    }
    return RemoteSessionModel.fromJson(sessionJson.cast<String, dynamic>());
  }

  Future<List<SessionAttachmentModel>> uploadSessionAttachments(
    AuthConfig config, {
    required String sessionId,
    required List<PendingSessionAttachmentModel> files,
  }) async {
    if (files.isEmpty) {
      return const [];
    }

    return _withResolvedConfig(config, (effectiveConfig) async {
      final request = http.MultipartRequest(
        'POST',
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/attachments',
        ),
      );
      request.headers.addAll(_authHeaders(effectiveConfig));

      for (final file in files) {
        request.files.add(
          await http.MultipartFile.fromPath(
            'files',
            file.path,
            filename: file.name,
          ),
        );
      }

      final streamedResponse = await _gatewayHttpClient.send(request);
      final response = await http.Response.fromStream(streamedResponse);
      if (response.statusCode != 201) {
        throw _responseException(response, '附件上传失败');
      }

      final json = _tryDecodeJsonObject(response.body);
      if (json == null) {
        throw Exception(AppText.current('网关返回了无法识别的附件上传结果。'));
      }

      return ((json['attachments'] as List?) ?? const [])
          .map(
            (item) => SessionAttachmentModel.fromJson(
              (item as Map).cast<String, dynamic>(),
            ),
          )
          .toList();
    }, retryPrimaryOnFailure: false);
  }

  Future<RemoteSessionModel> interruptSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/interrupt',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '中断会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的会话中断结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> hideSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/hide',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '隐藏会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的隐藏结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> unhideSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/unhide',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '取消隐藏会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的取消隐藏结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> pinSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/pin',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '置顶会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的置顶结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> unpinSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/unpin',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '取消置顶会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的取消置顶结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> updateSessionDisplayName(
    AuthConfig config, {
    required String sessionId,
    required String displayName,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/display-name',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'displayName': displayName}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '重命名会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的重命名结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<void> deleteSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/sessions/$sessionId'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '删除会话失败'));
    }
  }

  Future<RemoteSessionModel> steerSession(
    AuthConfig config, {
    required String sessionId,
    required String prompt,
    String? clientUserMessageId,
    String? deliveryMode,
    List<SessionAttachmentModel> attachments = const [],
    List<WorkspaceFileReferenceModel> workspaceFileRefs = const [],
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/steer',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'prompt': prompt,
          'clientUserMessageId': ?clientUserMessageId,
          'deliveryMode': ?deliveryMode,
          if (attachments.isNotEmpty)
            'attachments': attachments.map((item) => item.toJson()).toList(),
          if (workspaceFileRefs.isNotEmpty)
            'workspaceFileRefs': workspaceFileRefs
                .map((item) => item.toJson())
                .toList(),
        }),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '插话失败');
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的会话插话结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<({String path, String parentPath, List<DirectoryEntryModel> entries})>
  listDirectory(AuthConfig config, String path) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/list',
          queryParameters: {'path': path},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404) {
      throw Exception(AppText.current('目录接口不存在，请检查网关地址是否只填写到域名或端口。'));
    }
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '加载目录列表失败'));
    }

    return (
      path: json['path']?.toString() ?? path,
      parentPath: json['parentPath']?.toString() ?? '/',
      entries: ((json['entries'] as List?) ?? const [])
          .map(
            (item) => DirectoryEntryModel.fromJson(
              (item as Map).cast<String, dynamic>(),
            ),
          )
          .toList(),
    );
  }

  Future<({String path, String? parentPath, List<DirectoryEntryModel> entries})>
  listWorkspaceDirectory(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/list',
          queryParameters: {'workspacePath': workspacePath, 'path': path},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404) {
      throw Exception(AppText.current('工作区文件浏览接口不存在，请升级 gateway。'));
    }
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '加载工作区文件失败'));
    }

    return (
      path: json['path']?.toString() ?? path,
      parentPath: json['parentPath']?.toString(),
      entries: ((json['entries'] as List?) ?? const [])
          .map(
            (item) => DirectoryEntryModel.fromJson(
              (item as Map).cast<String, dynamic>(),
            ),
          )
          .toList(),
    );
  }

  Future<WorkspaceGitStatusModel> fetchWorkspaceGitStatus(
    AuthConfig config, {
    required String workspacePath,
    int offset = 0,
    int limit = 50,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/git-status',
          queryParameters: {
            'workspacePath': workspacePath,
            'offset': offset.clamp(0, 2000).toString(),
            'limit': limit.clamp(1, 50).toString(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode == 404) {
      throw Exception(AppText.current('Git 状态接口不存在，请升级 Gateway。'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '读取 Git 状态失败'));
    }
    return WorkspaceGitStatusModel.fromJson(json);
  }

  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/git-history',
          queryParameters: {
            'workspacePath': workspacePath,
            'limit': limit.clamp(1, 20).toString(),
            if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode == 404) {
      throw Exception(AppText.current('Git 提交记录接口不存在，请升级 Gateway。'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '读取 Git 提交记录失败'));
    }
    return WorkspaceGitHistoryPage.fromJson(json);
  }

  Future<List<WorkspaceFileReferenceModel>> searchWorkspaceFiles(
    AuthConfig config, {
    required String workspacePath,
    required String query,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/workspace/search',
          queryParameters: {'workspacePath': workspacePath, 'query': query},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404) {
      throw Exception(AppText.current('工作区文件搜索接口不存在，请升级 gateway。'));
    }
    if (response.statusCode != 200 || json == null) {
      throw Exception(_friendlyErrorMessage(response, '搜索工作区文件失败'));
    }

    return ((json['results'] as List?) ?? const [])
        .map(
          (item) => WorkspaceFileReferenceModel.fromJson(
            (item as Map).cast<String, dynamic>(),
          ),
        )
        .toList();
  }

  Future<InputRequestModel> resolveInputRequest(
    AuthConfig config, {
    required String sessionId,
    required String requestId,
    required Map<String, List<String>> answers,
    String? submissionId,
    List<String> skippedQuestionIds = const [],
    bool continueAfterTurn = false,
    bool cancel = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/input-requests/$requestId/resolve',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'answers': answers,
          'submissionId': ?submissionId,
          'skippedQuestionIds': skippedQuestionIds,
          'continueAfterTurn': continueAfterTurn,
          if (cancel) 'cancel': true,
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '提交选择项失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('网关返回了无法识别的选择项结果。'));
    }

    return InputRequestModel.fromJson(
      (json['request'] as Map).cast<String, dynamic>(),
    );
  }
}

int? _nonNegativeInt(Object? value) {
  final parsed = value is int
      ? value
      : value is num
      ? value.round()
      : int.tryParse(value?.toString() ?? '');
  return parsed != null && parsed >= 0 ? parsed : null;
}
