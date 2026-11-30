import 'package:shared_preferences/shared_preferences.dart';

import '../models/app_cache_usage.dart';
import 'generated_image_cache_service.dart';

abstract interface class AppCacheManagement {
  Future<AppCacheUsage> loadUsage({required String namespaceId});

  Future<void> clearNamespace(String namespaceId);

  Future<void> clearAll();
}

class AppCacheClearException implements Exception {
  const AppCacheClearException();
}

class AppCacheManagementService implements AppCacheManagement {
  AppCacheManagementService({
    GeneratedImageCacheService? imageCache,
    Future<SharedPreferences> Function()? preferencesProvider,
    DateTime Function()? clock,
  }) : _imageCache = imageCache ?? GeneratedImageCacheService.instance,
       _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance,
       _clock = clock ?? DateTime.now;

  static final AppCacheManagementService instance = AppCacheManagementService();
  static const String _lastClearedAtKey = 'app_cache_last_cleared_at_v1';

  final GeneratedImageCacheService _imageCache;
  final Future<SharedPreferences> Function() _preferencesProvider;
  final DateTime Function() _clock;

  @override
  Future<AppCacheUsage> loadUsage({required String namespaceId}) async {
    final results = await Future.wait<Object?>([
      _imageCache.getUsage(),
      _imageCache.getUsage(namespaceId: namespaceId),
      _loadLastClearedAt(),
    ]);
    final images = results[0] as GeneratedImageCacheUsage;
    final namespaceImages = results[1] as GeneratedImageCacheUsage;
    return AppCacheUsage(
      imageBytes: images.bytes,
      imageFileCount: images.fileCount,
      currentNamespaceImageBytes: namespaceImages.bytes,
      currentNamespaceImageFileCount: namespaceImages.fileCount,
      lastClearedAt: results[2] as DateTime?,
    );
  }

  @override
  Future<void> clearNamespace(String namespaceId) async {
    await _clearImages(
      clearImages: () => _imageCache.clearNamespace(namespaceId),
    );
  }

  @override
  Future<void> clearAll() async {
    await _clearImages(clearImages: _imageCache.clearAll);
  }

  Future<void> _clearImages({
    required Future<void> Function() clearImages,
  }) async {
    var failed = false;
    try {
      await clearImages();
    } catch (_) {
      failed = true;
    }
    if (failed) {
      throw const AppCacheClearException();
    }
    final preferences = await _preferencesProvider();
    await preferences.setString(
      _lastClearedAtKey,
      _clock().toUtc().toIso8601String(),
    );
  }

  Future<DateTime?> _loadLastClearedAt() async {
    final preferences = await _preferencesProvider();
    return DateTime.tryParse(preferences.getString(_lastClearedAtKey) ?? '');
  }
}
