import 'dart:io';

import 'package:flutter/services.dart';

typedef SessionFileNativeInvoker =
    Future<Object?> Function(String method, Map<String, Object?> arguments);

class SessionFileSaveService {
  SessionFileSaveService({SessionFileNativeInvoker? nativeInvoker})
    : _invoke = nativeInvoker ?? _invokeNative;

  static const _channel = MethodChannel('rcoding/session_file');
  final SessionFileNativeInvoker _invoke;

  static Future<Object?> _invokeNative(
    String method,
    Map<String, Object?> arguments,
  ) => _channel.invokeMethod<Object?>(method, arguments);

  Future<bool> save(String fileName, File file) async {
    if (!await file.exists()) {
      throw const FileSystemException('下载文件不存在');
    }
    // 只把路径交给原生导出，避免整份大文件通过 MethodChannel 复制进内存。
    final result = await _invoke('saveFile', {
      'path': file.path,
      'fileName': fileName,
    });
    return result == true;
  }
}
