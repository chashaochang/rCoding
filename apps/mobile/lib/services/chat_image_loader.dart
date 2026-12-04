import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import '../models/chat_image.dart';
import 'chat_image_save_service.dart';
import 'chat_image_disk_index.dart';
import 'generated_image_cache_service.dart';
import 'relay_e2ee_http_client.dart';

// 正文、悬浮缩略图和全屏预览共享进行中请求及短期结果，避免重复下载。
const _maxRetainedImages = 16;
const _maxRetainedBytes = 32 * 1024 * 1024;
final _resolved =
    <Object, ({ResolvedChatImage image, DateTime at, int bytes})>{};
final _inFlight = <Object, Future<ResolvedChatImage?>>{};
var _retainedBytes = 0;

Future<ResolvedChatImage?> resolveChatImage(
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService, {
  bool refresh = false,
}) {
  final headers =
      source.headers.entries.map((e) => '${e.key}:${e.value}').toList()..sort();
  final key = (
    cacheService,
    cacheService.generation,
    source.namespaceId,
    source.sessionId,
    source.originalSource,
    source.uri,
    source.sha256,
    headers.join('\n'),
    source.sha256?.isNotEmpty == true ? null : source.bytes,
  );
  final cached = _resolved.remove(key);
  if (cached != null) {
    _retainedBytes -= cached.bytes;
    if (!refresh &&
        DateTime.now().difference(cached.at) < const Duration(seconds: 30)) {
      _resolved[key] = cached;
      _retainedBytes += cached.bytes;
      return _inFlight[key] ??=
          () async {
            final provider = cached.image.provider;
            // 系统回收或容量淘汰后，不继续向缩略图返回已不存在的文件。
            if (provider is! FileImage || await provider.file.exists()) {
              return cached.image;
            }
            _resolved.remove(key);
            return _loadChatImage(source, cacheService);
          }().whenComplete(() {
            _inFlight.remove(key);
          });
    }
  }
  return _inFlight[key] ??=
      _loadChatImage(source, cacheService, refresh: refresh)
          .then((image) {
            if (image != null) {
              final bytes = image.provider is MemoryImage
                  ? (image.provider as MemoryImage).bytes.length
                  : 0;
              if (bytes <= _maxRetainedBytes) {
                _resolved[key] = (
                  image: image,
                  at: DateTime.now(),
                  bytes: bytes,
                );
                _retainedBytes += bytes;
                while (_resolved.length > _maxRetainedImages ||
                    _retainedBytes > _maxRetainedBytes) {
                  _retainedBytes -= _resolved
                      .remove(_resolved.keys.first)!
                      .bytes;
                }
              }
            }
            return image;
          })
          .whenComplete(() {
            _inFlight.remove(key);
          });
}

const _maxChatImageDownloadBytes = 25 * 1024 * 1024;

class ResolvedChatImage {
  const ResolvedChatImage({required this.provider, required this.saveSource});

  final ImageProvider provider;
  final ChatImageSaveSource saveSource;
}

String _suggestedChatImageFileName(ChatImageSourceModel source) {
  final hash = source.sha256?.trim() ?? '';
  if (hash.length >= 12) {
    return 'rCoding-${hash.substring(0, 12)}';
  }
  final label = source.displayLabel.trim();
  return label.isEmpty ? 'rCoding-image' : label;
}

String _chatImageMimeType(
  ChatImageSourceModel source,
  http.BaseResponse response,
) {
  final value = source.mimeType ?? response.headers['content-type'];
  final normalized = value?.split(';').first.trim().toLowerCase() ?? '';
  return normalized.startsWith('image/') ? normalized : 'image/png';
}

Future<void> _persistDirectChatImage(
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService,
  List<int> bytes,
  int generation,
) async {
  try {
    await cacheService.putBytes(
      namespaceId: source.namespaceId!,
      sessionId: source.sessionId!,
      sha256Value: source.sha256!,
      mimeType: source.mimeType ?? 'image/png',
      bytes: bytes,
      expectedGeneration: generation,
    );
  } catch (_) {
    // 实时图片已经可以展示，缓存失败不影响当前会话。
  }
}

Future<ResolvedChatImage?> _loadChatImage(
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService, {
  bool refresh = false,
}) async {
  final generation = cacheService.generation;
  final suggestedFileName = _suggestedChatImageFileName(source);
  final directBytes = source.bytes;
  if (directBytes != null && directBytes.isNotEmpty) {
    if (source.cacheEligible) {
      await _persistDirectChatImage(
        source,
        cacheService,
        directBytes,
        generation,
      );
    }
    return ResolvedChatImage(
      provider: MemoryImage(directBytes),
      saveSource: ChatImageSaveSource.bytes(
        bytes: directBytes,
        mimeType: source.mimeType ?? 'image/png',
        suggestedFileName: suggestedFileName,
      ),
    );
  }

  if (source.cacheEligible && !refresh) {
    try {
      final cached = await cacheService.find(
        namespaceId: source.namespaceId!,
        sessionId: source.sessionId!,
        sha256Value: source.sha256!,
        mimeType: source.mimeType ?? 'image/png',
      );
      if (cached != null) {
        return ResolvedChatImage(
          provider: FileImage(cached),
          saveSource: ChatImageSaveSource.file(
            file: cached,
            mimeType: source.mimeType ?? 'image/png',
            suggestedFileName: suggestedFileName,
          ),
        );
      }
    } catch (_) {
      // 缓存不可用时继续尝试 Gateway 图片代理。
    }
  }

  if (!source.cacheEligible && !refresh) {
    try {
      final cached = await findChatImageOnDisk(source, cacheService);
      if (cached != null) {
        return ResolvedChatImage(
          provider: FileImage(cached.file),
          saveSource: ChatImageSaveSource.file(
            file: cached.file,
            mimeType: cached.mimeType,
            suggestedFileName: suggestedFileName,
          ),
        );
      }
    } catch (_) {
      /* 磁盘不可用时仍可联网预览。 */
    }
  }

  final uri = source.uri;
  if (uri == null) {
    return null;
  }
  final client = createRelayE2eeClient();
  // 总时限包含响应头和正文；超时主动关闭连接，而非仅放弃等待。
  final deadline = Timer(const Duration(seconds: 30), client.close);
  try {
    final response = await client
        .send(http.Request('GET', uri)..headers.addAll(source.headers))
        .timeout(const Duration(seconds: 30));
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        (response.contentLength ?? 0) > _maxChatImageDownloadBytes) {
      return null;
    }
    final buffer = BytesBuilder(copy: false);
    await for (final chunk in response.stream.timeout(
      const Duration(seconds: 30),
    )) {
      if (buffer.length + chunk.length > _maxChatImageDownloadBytes) {
        return null;
      }
      buffer.add(chunk);
    }
    final bytes = buffer.takeBytes();
    if (bytes.isEmpty) return null;
    final mimeType = _chatImageMimeType(source, response);
    if (generation == cacheService.generation &&
        (source.cacheEligible || chatImageDiskKey(source) != null)) {
      try {
        final file = source.cacheEligible
            ? await cacheService.putBytes(
                namespaceId: source.namespaceId!,
                sessionId: source.sessionId!,
                sha256Value: source.sha256!,
                mimeType: mimeType,
                bytes: bytes,
                expectedGeneration: generation,
              )
            : await persistChatImageSource(
                source,
                cacheService,
                bytes,
                mimeType,
                expectedGeneration: generation,
              );
        if (file == null) throw const FormatException('图片缓存不可用');
        if (!await file.exists()) throw const FormatException('图片缓存已回收');
        return ResolvedChatImage(
          provider: FileImage(file),
          saveSource: ChatImageSaveSource.file(
            file: file,
            mimeType: mimeType,
            suggestedFileName: suggestedFileName,
          ),
        );
      } catch (_) {
        // 磁盘缓存失败时仍使用已下载的内存数据完成当前预览。
      }
    }
    return ResolvedChatImage(
      provider: MemoryImage(bytes),
      saveSource: ChatImageSaveSource.bytes(
        bytes: bytes,
        mimeType: mimeType,
        suggestedFileName: suggestedFileName,
      ),
    );
  } catch (_) {
    return null;
  } finally {
    deadline.cancel();
    client.close();
  }
}
