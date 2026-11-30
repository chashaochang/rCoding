import '../models/auth_config.dart';
import 'local_storage_service.dart';

class SessionProviderPreferenceService {
  SessionProviderPreferenceService({LocalStorageService? storageService})
    : _storageService = storageService ?? LocalStorageService();

  final LocalStorageService _storageService;

  Future<String?> load(String namespaceId, AuthConfig config) {
    return _storageService.loadSessionProviderPreference(namespaceId, config);
  }

  Future<void> save(
    String namespaceId,
    AuthConfig config,
    String? providerConfigId,
  ) {
    return _storageService.saveSessionProviderPreference(
      namespaceId,
      config,
      providerConfigId,
    );
  }
}
