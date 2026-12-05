import 'dart:io';

import 'package:flutter/services.dart';
import 'package:path/path.dart' as path;

typedef ChatImageNativeInvoker =
    Future<Object?> Function(String method, Map<String, Object?> arguments);
typedef ChatImageTemporaryDirectoryProvider = Future<Directory> Function();

bool isChatImageSavePlatformSupported(String operatingSystem) {
  return operatingSystem == 'android' ||
      operatingSystem == 'ios' ||
      operatingSystem == 'ohos';
}

enum ChatImageSaveFailure {
  unsupportedPlatform,
  permissionDenied,
  permissionPermanentlyDenied,
  imageUnavailable,
  imageTooLarge,
  invalidImage,
  saveFailed,
}

class ChatImageSaveException implements Exception {
  const ChatImageSaveException(this.failure, [this.detail]);

  final ChatImageSaveFailure failure;
  final String? detail;

  @override
  String toString() => detail ?? failure.name;
}

class ChatImageSaveSource {
  const ChatImageSaveSource._({
    required this.mimeType,
    required this.suggestedFileName,
    this.bytes,
    this.file,
  });

  factory ChatImageSaveSource.bytes({
    required Uint8List bytes,
    required String mimeType,
    required String suggestedFileName,
  }) {
    return ChatImageSaveSource._(
      bytes: bytes,
      mimeType: mimeType,
      suggestedFileName: suggestedFileName,
    );
  }

  factory ChatImageSaveSource.file({
    required File file,
    required String mimeType,
    required String suggestedFileName,
  }) {
    return ChatImageSaveSource._(
      file: file,
      mimeType: mimeType,
      suggestedFileName: suggestedFileName,
    );
  }

  final Uint8List? bytes;
  final File? file;
  final String mimeType;
  final String suggestedFileName;
}

abstract interface class ChatImageSaver {
  Future<void> save(ChatImageSaveSource source);
}

class ChatImageSaveService implements ChatImageSaver {
  ChatImageSaveService({
    ChatImageNativeInvoker? nativeInvoker,
    this.temporaryDirectoryProvider,
    bool? supportedPlatform,
    this.maxBytes = defaultMaxBytes,
  }) : _nativeInvoker = nativeInvoker ?? _invokeNative,
       _supportedPlatform =
           supportedPlatform ??
           isChatImageSavePlatformSupported(Platform.operatingSystem);

  static const int defaultMaxBytes = 25 * 1024 * 1024;
  static const MethodChannel _channel = MethodChannel('rcoding/image_gallery');

  final ChatImageNativeInvoker _nativeInvoker;
  final ChatImageTemporaryDirectoryProvider? temporaryDirectoryProvider;
  final bool _supportedPlatform;
  final int maxBytes;

  static Future<Object?> _invokeNative(
    String method,
    Map<String, Object?> arguments,
  ) {
    return _channel.invokeMethod<Object?>(method, arguments);
  }

  @override
  Future<void> save(ChatImageSaveSource source) async {
    if (!_supportedPlatform) {
      throw const ChatImageSaveException(
        ChatImageSaveFailure.unsupportedPlatform,
      );
    }

    final mimeType = source.mimeType.trim().toLowerCase();
    if (!mimeType.startsWith('image/')) {
      throw const ChatImageSaveException(ChatImageSaveFailure.invalidImage);
    }

    File? temporaryFile;
    try {
      final sourceFile = source.file;
      final bytes = source.bytes;
      final int size;
      if (sourceFile != null) {
        if (!await sourceFile.exists()) {
          throw const ChatImageSaveException(
            ChatImageSaveFailure.imageUnavailable,
          );
        }
        size = await sourceFile.length();
      } else {
        if (bytes == null || bytes.isEmpty) {
          throw const ChatImageSaveException(
            ChatImageSaveFailure.imageUnavailable,
          );
        }
        size = bytes.length;
      }

      if (size <= 0) {
        throw const ChatImageSaveException(
          ChatImageSaveFailure.imageUnavailable,
        );
      }
      if (size > maxBytes) {
        throw const ChatImageSaveException(ChatImageSaveFailure.imageTooLarge);
      }

      final directory = await _resolveTemporaryDirectory();
      await directory.create(recursive: true);
      temporaryFile = File(
        path.join(
          directory.path,
          '.rcoding-save-$pid-${DateTime.now().microsecondsSinceEpoch}'
          '${_extensionForMimeType(mimeType)}',
        ),
      );
      if (sourceFile != null) {
        // 文件缓存可能位于 Dart VM 自己的临时目录，流式复制到原生明确允许的目录。
        await sourceFile.openRead().pipe(temporaryFile.openWrite());
      } else {
        await temporaryFile.writeAsBytes(bytes!, flush: true);
      }

      final result = await _nativeInvoker('saveImage', <String, Object?>{
        'path': temporaryFile.path,
        'mimeType': mimeType,
        'fileName': _normalizedFileName(source.suggestedFileName, mimeType),
      });
      if (result != true) {
        throw const ChatImageSaveException(ChatImageSaveFailure.saveFailed);
      }
    } on ChatImageSaveException {
      rethrow;
    } on PlatformException catch (error) {
      throw ChatImageSaveException(
        _failureForPlatformCode(error.code),
        error.message,
      );
    } catch (error) {
      throw ChatImageSaveException(
        ChatImageSaveFailure.saveFailed,
        error.toString(),
      );
    } finally {
      if (temporaryFile != null && await temporaryFile.exists()) {
        try {
          await temporaryFile.delete();
        } catch (_) {
          // 临时图片位于系统缓存目录，删除失败时交由系统后续回收。
        }
      }
    }
  }

  Future<Directory> _resolveTemporaryDirectory() async {
    final provider = temporaryDirectoryProvider;
    if (provider != null) {
      return provider();
    }
    final value = await _nativeInvoker(
      'getSaveCacheDirectory',
      const <String, Object?>{},
    );
    final directoryPath = value is String ? value.trim() : '';
    if (directoryPath.isEmpty) {
      throw const ChatImageSaveException(ChatImageSaveFailure.saveFailed);
    }
    return Directory(directoryPath);
  }

  ChatImageSaveFailure _failureForPlatformCode(String code) {
    return switch (code) {
      'permission_denied' => ChatImageSaveFailure.permissionDenied,
      'permission_permanently_denied' =>
        ChatImageSaveFailure.permissionPermanentlyDenied,
      'image_unavailable' => ChatImageSaveFailure.imageUnavailable,
      'image_too_large' => ChatImageSaveFailure.imageTooLarge,
      'invalid_image' || 'invalid_path' => ChatImageSaveFailure.invalidImage,
      _ => ChatImageSaveFailure.saveFailed,
    };
  }

  String _normalizedFileName(String value, String mimeType) {
    var safe = value.trim().replaceAll(
      RegExp(r'[\\/:*?"<>|\u0000-\u001F]'),
      '_',
    );
    safe = path.basename(safe);
    if (safe.isEmpty || safe == '.' || safe == '..') {
      safe = 'rCoding-image';
    }
    final extension = _extensionForMimeType(mimeType);
    if (!safe.toLowerCase().endsWith(extension)) {
      safe = '${path.basenameWithoutExtension(safe)}$extension';
    }
    return safe;
  }

  String _extensionForMimeType(String mimeType) {
    return switch (mimeType) {
      'image/jpeg' || 'image/jpg' => '.jpg',
      'image/webp' => '.webp',
      'image/gif' => '.gif',
      'image/heic' || 'image/heif' => '.heic',
      _ => '.png',
    };
  }
}
