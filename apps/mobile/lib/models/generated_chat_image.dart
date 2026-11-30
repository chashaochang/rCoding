class GeneratedChatImageModel {
  const GeneratedChatImageModel({
    required this.imageId,
    required this.sha256,
    required this.mimeType,
    required this.byteSize,
    required this.relativePath,
    required this.historyAvailable,
    this.turnId,
    this.base64,
    this.revisedPrompt,
  });

  final String imageId;
  final String sha256;
  final String mimeType;
  final int byteSize;
  final String relativePath;
  final bool historyAvailable;
  final String? turnId;
  final String? base64;
  final String? revisedPrompt;

  String get identityKey => sha256.isNotEmpty ? sha256 : relativePath;

  GeneratedChatImageModel withoutBase64() {
    if (base64 == null) {
      return this;
    }
    return GeneratedChatImageModel(
      imageId: imageId,
      sha256: sha256,
      mimeType: mimeType,
      byteSize: byteSize,
      relativePath: relativePath,
      historyAvailable: historyAvailable,
      turnId: turnId,
      revisedPrompt: revisedPrompt,
    );
  }

  factory GeneratedChatImageModel.fromPayload(Map<String, dynamic> payload) {
    final rawSize = payload['byteSize'];
    return GeneratedChatImageModel(
      imageId: payload['imageId']?.toString() ?? '',
      sha256: payload['sha256']?.toString() ?? '',
      mimeType: payload['mimeType']?.toString() ?? 'application/octet-stream',
      byteSize: rawSize is int ? rawSize : int.tryParse('$rawSize') ?? 0,
      relativePath: payload['relativePath']?.toString() ?? '',
      historyAvailable: payload['historyAvailable'] == true,
      turnId: payload['turnId']?.toString(),
      base64: payload['base64']?.toString(),
      revisedPrompt: payload['revisedPrompt']?.toString(),
    );
  }
}
