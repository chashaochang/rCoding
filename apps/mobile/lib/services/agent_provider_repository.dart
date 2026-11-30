import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../models/runtime_model_catalog.dart';
import '../models/pi_model_metadata.dart';
import 'gateway_api.dart';
import 'gateway_endpoint.dart';
import 'local_storage_service.dart';

enum AgentProviderBindingState { available, missing, disabled }

class AgentProviderBindingResult {
  const AgentProviderBindingResult({required this.state, this.provider});

  final AgentProviderBindingState state;
  final AgentProviderConfigModel? provider;
}

class AgentProviderRepository {
  RuntimeModelCatalogModel? peekModelCatalog(AuthConfig config) {
    return _modelCatalogCache[_modelCatalogKey(config)];
  }

  Future<RuntimeModelCatalogModel> loadModelCatalog(
    AuthConfig config, {
    bool forceRefresh = false,
  }) async {
    final key = _modelCatalogKey(config);
    if (!forceRefresh) {
      final memory = _modelCatalogCache[key];
      if (memory != null) {
        return memory;
      }
      final disk = await _storage.loadCachedRuntimeModelCatalog(config);
      if (disk != null) {
        _modelCatalogCache[key] = disk;
        return disk;
      }
    }

    final pending = _modelCatalogInFlight[key];
    if (pending != null) {
      return pending;
    }

    late final Future<RuntimeModelCatalogModel> request;
    request = _api
        .fetchRuntimeModels(config)
        .then((catalog) async {
          _modelCatalogCache[key] = catalog;
          try {
            await _storage.saveCachedRuntimeModelCatalog(config, catalog);
          } catch (_) {
            // 持久化缓存写入失败不阻断实时模型列表返回。
          }
          return catalog;
        })
        .whenComplete(() {
          if (identical(_modelCatalogInFlight[key], request)) {
            _modelCatalogInFlight.remove(key);
          }
        });
    _modelCatalogInFlight[key] = request;
    return request;
  }

  Future<PiModelMetadata> lookupPiModelMetadata(
    AuthConfig config, {
    required String modelId,
    required String modelProvider,
    String? baseUrl,
  }) => _api.fetchPiModelMetadata(
    config,
    modelId: modelId,
    modelProvider: modelProvider,
    baseUrl: baseUrl,
  );
  AgentProviderRepository({
    GatewayApi? api,
    LocalStorageService? storage,
    DateTime Function()? now,
  }) : _api = api ?? const GatewayApi(),
       _storage = storage ?? LocalStorageService(),
       _now = now ?? DateTime.now;

  static final AgentProviderRepository instance = AgentProviderRepository();

  static const cacheDuration = Duration(seconds: 30);
  // 与 Gateway 配置上限一致，旧满额列表追加官方项后也不能截断。
  static const maxProviders = maxAgentProviderConfigs;

  final GatewayApi _api;
  final LocalStorageService _storage;
  final DateTime Function() _now;
  final Map<String, _ProviderCacheEntry> _cache = {};
  final Map<String, Future<List<AgentProviderConfigModel>>> _inFlight = {};
  final Map<String, RuntimeModelCatalogModel> _modelCatalogCache = {};
  final Map<String, Future<RuntimeModelCatalogModel>> _modelCatalogInFlight =
      {};

  List<AgentProviderConfigModel>? peek(
    String namespaceId,
    AuthConfig config, {
    bool freshOnly = false,
  }) {
    final cached = _cache[_key(namespaceId, config)];
    if (cached == null ||
        (freshOnly && _now().difference(cached.loadedAt) >= cacheDuration)) {
      return null;
    }
    return cached.providers;
  }

  Future<List<AgentProviderConfigModel>> load(
    String namespaceId,
    AuthConfig config, {
    bool forceRefresh = false,
  }) {
    final key = _key(namespaceId, config);
    final cached = _cache[key];
    if (!forceRefresh &&
        cached != null &&
        _now().difference(cached.loadedAt) < cacheDuration) {
      return Future.value(cached.providers);
    }

    final pending = _inFlight[key];
    if (pending != null) {
      return pending;
    }

    late final Future<List<AgentProviderConfigModel>> request;
    request = _api
        .fetchProviders(config)
        .then(_normalizeProviders)
        .then((providers) {
          _cache[key] = _ProviderCacheEntry(
            providers: providers,
            loadedAt: _now(),
          );
          return providers;
        })
        .whenComplete(() {
          if (identical(_inFlight[key], request)) {
            _inFlight.remove(key);
          }
        });
    _inFlight[key] = request;
    return request;
  }

  Future<AgentProviderBindingResult> loadBinding(
    String namespaceId,
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) async {
    final normalizedId = providerId.trim();
    final providers = await load(
      namespaceId,
      config,
      forceRefresh: forceRefresh,
    );
    // Provider 总量已限制为 65，这里只在打开详情或前台恢复时做一次有界扫描。
    for (final provider in providers) {
      if (provider.id != normalizedId) {
        continue;
      }
      return AgentProviderBindingResult(
        state: provider.enabled
            ? AgentProviderBindingState.available
            : AgentProviderBindingState.disabled,
        provider: provider,
      );
    }
    return const AgentProviderBindingResult(
      state: AgentProviderBindingState.missing,
    );
  }

  Future<AgentProviderConfigModel> create(
    String namespaceId,
    AuthConfig config,
    AgentProviderConfigDraft draft,
  ) async {
    final provider = await _api.createProvider(config, draft);
    _upsert(namespaceId, config, provider, append: true);
    return provider;
  }

  Future<AgentProviderConfigModel> update(
    String namespaceId,
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    final provider = await _api.updateProvider(config, providerId, draft);
    _upsert(namespaceId, config, provider);
    return provider;
  }

  Future<ProviderTestResultModel> test(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) {
    return _api.testProvider(config, providerId, draft);
  }

  Future<AgentProviderConfigModel> refreshModels(
    String namespaceId,
    AuthConfig config,
    String providerId,
  ) async {
    final provider = await _api.refreshProviderModels(config, providerId);
    _upsert(namespaceId, config, provider);
    return provider;
  }

  Future<void> delete(
    String namespaceId,
    AuthConfig config,
    String providerId,
  ) async {
    await _api.deleteProvider(config, providerId);
    final key = _key(namespaceId, config);
    final cached = _cache[key];
    if (cached == null) {
      return;
    }
    _cache[key] = _ProviderCacheEntry(
      providers: List.unmodifiable(
        cached.providers.where((item) => item.id != providerId),
      ),
      loadedAt: _now(),
    );
  }

  void invalidate(String namespaceId, AuthConfig config) {
    _cache.remove(_key(namespaceId, config));
  }

  Future<Map<String, dynamic>> officialAccount(
    AuthConfig config,
    String providerId,
  ) => _api.fetchOfficialCodexAccount(config, providerId);

  Future<Map<String, dynamic>> startOfficialLogin(
    AuthConfig config,
    String providerId,
  ) => _api.startOfficialCodexLogin(config, providerId);

  Future<void> cancelOfficialLogin(
    AuthConfig config,
    String providerId,
    String loginId,
  ) => _api.cancelOfficialCodexLogin(config, providerId, loginId);

  Future<void> logoutOfficialAccount(AuthConfig config, String providerId) =>
      _api.logoutOfficialCodex(config, providerId);

  Future<Map<String, dynamic>> antigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) => _api.fetchAntigravityAccount(
    config,
    providerId,
    forceRefresh: forceRefresh,
  );

  Future<Map<String, dynamic>> startAntigravityLogin(
    AuthConfig config,
    String providerId,
  ) => _api.startAntigravityLogin(config, providerId);

  Future<Map<String, dynamic>> submitAntigravityLoginCode(
    AuthConfig config,
    String providerId,
    String loginId,
    String code,
  ) => _api.submitAntigravityLoginCode(config, providerId, loginId, code);

  Future<void> cancelAntigravityLogin(
    AuthConfig config,
    String providerId, {
    String? loginId,
  }) => _api.cancelAntigravityLogin(config, providerId, loginId: loginId);

  Future<void> logoutAntigravityAccount(
    AuthConfig config,
    String providerId,
  ) => _api.logoutAntigravityAccount(config, providerId);

  Future<Map<String, dynamic>> updateAntigravityAccountLabel(
    AuthConfig config,
    String providerId,
    String accountLabel,
  ) => _api.updateAntigravityAccountLabel(config, providerId, accountLabel);

  void _upsert(
    String namespaceId,
    AuthConfig config,
    AgentProviderConfigModel provider, {
    bool append = false,
  }) {
    final key = _key(namespaceId, config);
    final cached = _cache[key];
    if (cached == null) {
      return;
    }
    final existingIndex = cached.providers.indexWhere(
      (item) => item.id == provider.id,
    );
    if (existingIndex < 0 && !append) {
      // 缓存可能来自旧列表，未知单项不能让缓存变成不完整的权威列表。
      _cache.remove(key);
      return;
    }
    final providers = [...cached.providers];
    if (existingIndex >= 0) {
      providers[existingIndex] = provider;
    } else {
      providers.add(provider);
    }
    _cache[key] = _ProviderCacheEntry(
      providers: _normalizeProviders(providers),
      loadedAt: _now(),
    );
  }

  List<AgentProviderConfigModel> _normalizeProviders(
    List<AgentProviderConfigModel> providers,
  ) {
    final byId = <String, AgentProviderConfigModel>{};
    for (final provider in providers) {
      byId[provider.id] = provider;
      if (byId.length >= maxProviders) {
        break;
      }
    }
    final normalized = byId.values.toList()
      ..sort((left, right) => left.order.compareTo(right.order));
    return List.unmodifiable(normalized);
  }

  String _key(String namespaceId, AuthConfig config) {
    final namespace = namespaceId.trim();
    final origin = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    return '$namespace\u0000$origin';
  }

  String _modelCatalogKey(AuthConfig config) {
    final origin = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    return '$origin\u0000${config.username}';
  }
}

class _ProviderCacheEntry {
  const _ProviderCacheEntry({required this.providers, required this.loadedAt});

  final List<AgentProviderConfigModel> providers;
  final DateTime loadedAt;
}
