class AppCacheUsage {
  const AppCacheUsage({
    required this.imageBytes,
    required this.imageFileCount,
    required this.currentNamespaceImageBytes,
    required this.currentNamespaceImageFileCount,
    required this.lastClearedAt,
  });

  final int imageBytes;
  final int imageFileCount;
  final int currentNamespaceImageBytes;
  final int currentNamespaceImageFileCount;
  final DateTime? lastClearedAt;

  int get totalBytes => imageBytes;

  int get currentNamespaceBytes => currentNamespaceImageBytes;
}
