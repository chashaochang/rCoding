import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;

import '../l10n/app_text.dart';
import '../services/gateway_endpoint.dart';
import 'auth_config.dart';
import 'generated_chat_image.dart';

const maxInlineChatImageBytes = 10 * 1024 * 1024;
const _supportedInlineImageMimeTypes = <String>{
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
};

bool requiresSessionImageLinkResolution(String value) {
  final normalized = value.trim();
  return normalized.startsWith('/') ||
      normalized.toLowerCase().startsWith('file:') ||
      RegExp(r'^[A-Za-z]:[\\/]').hasMatch(normalized);
}

({Uint8List bytes, String mimeType, String sha256})? _parseInlineImageDataUrl(
  String value,
) {
  final match = RegExp(
    r'^data:(image/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]*={0,2})$',
    caseSensitive: false,
  ).firstMatch(value);
  if (match == null) {
    return null;
  }
  final mimeType = match.group(1)!.toLowerCase();
  final encoded = match.group(2)!;
  final maxEncodedLength = ((maxInlineChatImageBytes + 2) ~/ 3) * 4;
  if (!_supportedInlineImageMimeTypes.contains(mimeType) ||
      encoded.isEmpty ||
      encoded.length > maxEncodedLength ||
      encoded.length % 4 != 0) {
    return null;
  }
  final padding = encoded.endsWith('==')
      ? 2
      : encoded.endsWith('=')
      ? 1
      : 0;
  final decodedLength = (encoded.length ~/ 4) * 3 - padding;
  if (decodedLength <= 0 || decodedLength > maxInlineChatImageBytes) {
    return null;
  }
  try {
    final bytes = base64Decode(encoded);
    if (!_matchesInlineImageSignature(bytes, mimeType)) {
      return null;
    }
    return (
      bytes: bytes,
      mimeType: mimeType,
      sha256: crypto.sha256.convert(bytes).toString(),
    );
  } catch (_) {
    return null;
  }
}

bool _matchesInlineImageSignature(Uint8List bytes, String mimeType) {
  switch (mimeType) {
    case 'image/png':
      return bytes.length >= 8 &&
          bytes[0] == 0x89 &&
          bytes[1] == 0x50 &&
          bytes[2] == 0x4e &&
          bytes[3] == 0x47 &&
          bytes[4] == 0x0d &&
          bytes[5] == 0x0a &&
          bytes[6] == 0x1a &&
          bytes[7] == 0x0a;
    case 'image/jpeg':
      return bytes.length >= 3 &&
          bytes[0] == 0xff &&
          bytes[1] == 0xd8 &&
          bytes[2] == 0xff;
    case 'image/gif':
      if (bytes.length < 6) {
        return false;
      }
      final signature = ascii.decode(bytes.sublist(0, 6));
      return signature == 'GIF87a' || signature == 'GIF89a';
    case 'image/webp':
      return bytes.length >= 12 &&
          ascii.decode(bytes.sublist(0, 4)) == 'RIFF' &&
          ascii.decode(bytes.sublist(8, 12)) == 'WEBP';
  }
  return false;
}

bool isSupportedChatImagePath(String value) {
  final normalized = value.trim();
  if (normalized.isEmpty) {
    return false;
  }
  final parsed = Uri.tryParse(normalized);
  final path = parsed?.path.isNotEmpty == true
      ? parsed!.path
      : normalized.split(RegExp(r'[?#]')).first;
  return RegExp(
    r'\.(?:png|jpe?g|gif|webp)$',
    caseSensitive: false,
  ).hasMatch(path);
}

class ChatImageSourceModel {
  const ChatImageSourceModel({
    required this.originalSource,
    required this.displayLabel,
    required this.uri,
    this.headers = const {},
    this.namespaceId,
    this.sessionId,
    this.sha256,
    this.mimeType,
    this.bytes,
  });

  final String originalSource;
  final String displayLabel;
  final Uri? uri;
  final Map<String, String> headers;
  final String? namespaceId;
  final String? sessionId;
  final String? sha256;
  final String? mimeType;
  final Uint8List? bytes;

  bool get cacheEligible =>
      namespaceId?.trim().isNotEmpty == true &&
      sessionId?.trim().isNotEmpty == true &&
      RegExp(r'^[a-fA-F0-9]{64}$').hasMatch(sha256?.trim() ?? '');

  bool get canPreview => uri != null || bytes != null || cacheEligible;

  static ChatImageSourceModel fromSource({
    required String source,
    String? displayLabel,
    AuthConfig? config,
    String? sessionId,
    String? namespaceId,
    String? worktreePath,
  }) {
    final normalizedSource = source.trim();
    final label = displayLabel?.trim().isNotEmpty == true
        ? displayLabel!.trim()
        : normalizedSource;
    if (normalizedSource.isEmpty) {
      return ChatImageSourceModel(
        originalSource: source,
        displayLabel: label.isEmpty ? AppText.current('图片') : label,
        uri: null,
      );
    }

    if (normalizedSource.toLowerCase().startsWith('data:')) {
      final inlineImage = _parseInlineImageDataUrl(normalizedSource);
      return ChatImageSourceModel(
        // 不在图片模型中重复持有整段 Data URL，长会话可明显减少瞬时内存占用。
        originalSource: inlineImage == null
            ? 'data:image/invalid'
            : 'data:${inlineImage.mimeType};sha256,${inlineImage.sha256}',
        displayLabel: displayLabel?.trim().isNotEmpty == true
            ? displayLabel!.trim()
            : AppText.current('图片'),
        uri: null,
        mimeType: inlineImage?.mimeType,
        bytes: inlineImage?.bytes,
        sha256: inlineImage?.sha256,
        namespaceId: namespaceId,
        sessionId: sessionId,
      );
    }

    final parsed = Uri.tryParse(normalizedSource);
    if (parsed != null &&
        (parsed.scheme == 'http' || parsed.scheme == 'https') &&
        parsed.host.isNotEmpty) {
      return ChatImageSourceModel(
        originalSource: normalizedSource,
        displayLabel: label,
        uri: parsed,
        namespaceId: namespaceId,
        sessionId: sessionId,
      );
    }

    if (config == null ||
        sessionId == null ||
        sessionId.trim().isEmpty ||
        requiresSessionImageLinkResolution(normalizedSource)) {
      return ChatImageSourceModel(
        originalSource: normalizedSource,
        displayLabel: label,
        uri: null,
      );
    }

    return ChatImageSourceModel(
      originalSource: normalizedSource,
      displayLabel: label,
      uri: GatewayEndpoint.buildHttpUri(
        config,
        '/sessions/$sessionId/images',
        queryParameters: {
          'path': normalizedSource,
          if (worktreePath?.isNotEmpty == true) 'worktreePath': worktreePath!,
        },
      ),
      headers: {'Authorization': 'Bearer ${config.token}'},
      namespaceId: namespaceId,
      sessionId: sessionId,
    );
  }

  static ChatImageSourceModel fromGeneratedImage({
    required GeneratedChatImageModel image,
    required String namespaceId,
    required String sessionId,
    AuthConfig? config,
  }) {
    final networkSource = fromSource(
      source: image.relativePath,
      displayLabel: AppText.current('生成图片'),
      config: config,
      sessionId: sessionId,
      namespaceId: namespaceId,
    );
    Uint8List? bytes;
    final encoded = image.base64?.trim();
    if (encoded != null && encoded.isNotEmpty) {
      try {
        final decoded = base64Decode(encoded);
        if (image.sha256.trim().isEmpty ||
            crypto.sha256.convert(decoded).toString() ==
                image.sha256.trim().toLowerCase()) {
          bytes = decoded;
        }
      } catch (_) {
        // 实时图片数据损坏时保留 Gateway 路径和磁盘缓存回退能力。
      }
    }

    return ChatImageSourceModel(
      originalSource: image.relativePath.isEmpty
          ? image.imageId
          : image.relativePath,
      displayLabel: AppText.current('生成图片'),
      uri: networkSource.uri,
      headers: networkSource.headers,
      namespaceId: namespaceId,
      sessionId: sessionId,
      sha256: image.sha256,
      mimeType: image.mimeType,
      bytes: bytes,
    );
  }
}
