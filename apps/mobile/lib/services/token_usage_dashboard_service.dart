import '../models/auth_config.dart';
import '../models/token_usage_dashboard.dart';
import 'gateway_api.dart';

class TokenUsageDashboardService {
  TokenUsageDashboardService({GatewayApi? api})
    : _api = api ?? const GatewayApi();

  final GatewayApi _api;
  static const cacheDuration = Duration(seconds: 60);
  final Map<String, _CachedUsage> _cache = {};

  TokenUsageDashboardModel? peek(
    String namespaceId,
    AuthConfig config,
    TokenUsagePeriod period,
  ) {
    return _cache[_key(namespaceId, config, period)]?.value;
  }

  Future<TokenUsageDashboardModel> load(
    String namespaceId,
    AuthConfig config,
    TokenUsagePeriod period, {
    bool forceRefresh = false,
  }) async {
    final key = _key(namespaceId, config, period);
    final cached = _cache[key];
    if (!forceRefresh &&
        cached != null &&
        DateTime.now().difference(cached.loadedAt) < cacheDuration) {
      return cached.value;
    }
    final value = await _api.fetchTokenUsageDashboard(config, period);
    _cache[key] = _CachedUsage(value: value, loadedAt: DateTime.now());
    return value;
  }

  String _key(String namespaceId, AuthConfig config, TokenUsagePeriod period) {
    final normalizedNamespaceId = namespaceId.trim();
    final identity = normalizedNamespaceId.isEmpty
        ? '${config.baseUrl}|${config.username}'
        : normalizedNamespaceId;
    return '$identity|${period.apiValue}';
  }
}

class _CachedUsage {
  const _CachedUsage({required this.value, required this.loadedAt});
  final TokenUsageDashboardModel value;
  final DateTime loadedAt;
}
