import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as path;

import '../models/auth_config.dart';
import '../models/session_file_link.dart';
import 'session_file_download_service.dart';

/// 每次点击先由 Gateway 校验元数据，路径和版本均相同才复用完整文件。
class SessionFileDownloadCacheKey {
  SessionFileDownloadCacheKey({
    required AuthConfig config,
    required String sessionId,
    required SessionFileLinkModel file,
    String? namespaceId,
  }) : resourceId = _digest([
         config.baseUrl,
         config.username,
         config.token,
         namespaceId,
         sessionId,
         file.worktreePath,
         file.relativePath,
       ]),
       size = file.size,
       modifiedAt = file.modifiedAt;

  // 凭据只参与摘要，不把令牌、服务地址、会话或路径明文写入缓存目录。
  final String resourceId;
  final int size;
  final String modifiedAt;
  String get id => _digest([resourceId, size, modifiedAt]);
  bool get reusable => size >= 0 && modifiedAt.trim().isNotEmpty;

  static String _digest(List<Object?> values) =>
      sha256.convert(utf8.encode(jsonEncode(values))).toString();
}

/// 仅保存成功下载的文件；系统回收缓存后自动走正常下载，不依赖内存索引。
class SessionFileDownloadCache {
  SessionFileDownloadCache({
    Future<Directory> Function()? rootDirectoryProvider,
    DateTime Function()? clock,
    this.maxBytes = 2 * 1024 * 1024 * 1024,
    this.maxFiles = 32,
    this.maxAge = const Duration(days: 7),
  }) : _rootDirectoryProvider =
           rootDirectoryProvider ?? (() async => Directory.systemTemp),
       _clock = clock ?? DateTime.now,
       assert(maxBytes > 0),
       assert(maxFiles > 0);

  static final instance = SessionFileDownloadCache();
  static final _entryName = RegExp(r'^[0-9a-f]{64}[.]download$');
  final Future<Directory> Function() _rootDirectoryProvider;
  final DateTime Function() _clock;
  final int maxBytes;
  final int maxFiles;
  final Duration maxAge;
  final _leases = <String, int>{};
  Future<void> _mutation = Future.value();

  Future<T> _serialize<T>(Future<T> Function() action) {
    final next = _mutation.then((_) => action());
    _mutation = next.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    return next;
  }

  Future<Directory> _root() async {
    final base = await _rootDirectoryProvider();
    return Directory(path.join(base.path, 'completed-session-downloads-v1'));
  }

  Future<DownloadedSessionFile?> find(SessionFileDownloadCacheKey key) {
    return _serialize(() async {
      if (!key.reusable || key.size > maxBytes) return null;
      try {
        final file = File(
          path.join((await _root()).path, '${key.id}.download'),
        );
        final stat = await file.stat();
        if (await FileSystemEntity.type(file.path, followLinks: false) !=
                FileSystemEntityType.file ||
            stat.size != key.size ||
            _clock().difference(stat.modified) > maxAge) {
          if (!_leases.containsKey(file.path) &&
              await FileSystemEntity.type(file.path, followLinks: false) ==
                  FileSystemEntityType.file) {
            await file.delete();
          }
          return null;
        }
        await file.setLastModified(_clock());
        return _borrow(file);
      } on FileSystemException {
        return null;
      }
    });
  }

  /// 失败时仍交还原临时文件，不因缓存空间或权限问题阻断保存和安装。
  Future<DownloadedSessionFile> retain(
    SessionFileDownloadCacheKey key,
    DownloadedSessionFile download,
  ) {
    return _serialize(() async {
      if (!key.reusable || key.size > maxBytes) return download;
      File cached;
      try {
        if (await download.file.length() != key.size) return download;
        final root = await _root();
        await root.create(recursive: true);
        cached = File(path.join(root.path, '${key.id}.download'));
        // 不覆盖另一安装/保存流程正在使用的文件。
        if (_leases.containsKey(cached.path)) return download;
        if (!await _makeRoom(root, key.size)) return download;
        // 同一私有临时分区内原子移动，不复制或把大包读入内存。
        await download.file.setLastModified(_clock());
        await download.file.rename(cached.path);
      } on FileSystemException {
        return download;
      }
      final lease = _borrow(cached, sourceIndex: download.sourceIndex);
      try {
        await download.dispose();
      } on FileSystemException {
        // 原临时目录清理失败不影响已原子移动的完整缓存。
      }
      return lease;
    });
  }

  DownloadedSessionFile _borrow(File file, {int sourceIndex = 0}) {
    _leases.update(file.path, (count) => count + 1, ifAbsent: () => 1);
    return _CachedSessionFile(
      file,
      sourceIndex: sourceIndex,
      release: () => _serialize(() async {
        final count = _leases[file.path] ?? 0;
        if (count <= 1) {
          _leases.remove(file.path);
        } else {
          _leases[file.path] = count - 1;
        }
      }),
    );
  }

  Future<bool> _makeRoom(Directory root, int incomingBytes) async {
    final entries = <({File file, FileStat stat})>[];
    var bytes = 0;
    await for (final entity in root.list(followLinks: false)) {
      // 只清理本服务拥有的完整文件，不碰用户另存文件、目录或符号链接。
      if (entity is! File || !_entryName.hasMatch(path.basename(entity.path))) {
        continue;
      }
      final stat = await entity.stat();
      if (stat.type != FileSystemEntityType.file) continue;
      entries.add((file: entity, stat: stat));
      bytes += stat.size;
    }
    entries.sort((a, b) => a.stat.modified.compareTo(b.stat.modified));
    var count = entries.length;
    for (final entry in entries) {
      if (_leases.containsKey(entry.file.path)) continue;
      if (_clock().difference(entry.stat.modified) <= maxAge &&
          count < maxFiles &&
          bytes + incomingBytes <= maxBytes) {
        continue;
      }
      await entry.file.delete();
      count--;
      bytes -= entry.stat.size;
    }
    // 全部被占用时不扩大缓存；本次仍可正常使用临时下载文件。
    return count < maxFiles && bytes + incomingBytes <= maxBytes;
  }
}

class _CachedSessionFile extends DownloadedSessionFile {
  _CachedSessionFile(
    super.file, {
    required Future<void> Function() release,
    super.sourceIndex,
  }) : _release = release;

  final Future<void> Function() _release;
  bool _released = false;

  @override
  Future<void> dispose() async {
    if (_released) return;
    _released = true;
    // 归还借用权，不删除已完成文件，后续点击和进程重启仍可复用。
    await _release();
  }
}
