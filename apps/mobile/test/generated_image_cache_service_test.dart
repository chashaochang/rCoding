import 'dart:async';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';

void main() {
  late Directory root;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('rcoding-image-cache-test-');
  });

  tearDown(() async {
    if (await root.exists()) {
      await root.delete(recursive: true);
    }
  });

  test('清理与落盘串行，旧代图片和索引不会在清理后写回', () async {
    final started = Completer<void>();
    final release = Completer<void>();
    final service = GeneratedImageCacheService(
      rootDirectoryProvider: () async {
        if (!started.isCompleted) {
          started.complete();
          await release.future;
        }
        return root;
      },
    );
    final bytes = [5, 6, 7];
    final writing = service.putBytes(
      namespaceId: 'n',
      sessionId: 's',
      sha256Value: sha256.convert(bytes).toString(),
      mimeType: 'image/png',
      bytes: bytes,
    );
    final rejected = expectLater(writing, throwsStateError);
    await started.future;
    final clearing = service.clearAll();
    release.complete();
    await rejected;
    await clearing;
    await expectLater(
      service.writeMetadata(
        namespaceId: 'n',
        sessionId: 's',
        key: 'old',
        value: {'image': 'old'},
        expectedGeneration: 0,
      ),
      throwsStateError,
    );
    expect((await service.getUsage()).fileCount, 0);
    expect(
      await service.readMetadata(namespaceId: 'n', sessionId: 's', key: 'old'),
      isNull,
    );
  });

  test('批量写入保持磁盘字节与文件预算，目录元数据不算图片', () async {
    final service = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
      maxBytes: 18,
      maxFiles: 3,
    );
    for (var i = 0; i < 10; i++) {
      final bytes = [i, i, i, i, i, i];
      await service.putBytes(
        namespaceId: 'n',
        sessionId: 's',
        sha256Value: sha256.convert(bytes).toString(),
        mimeType: 'image/png',
        bytes: bytes,
      );
      final usage = await service.getUsage();
      expect(usage.bytes, lessThanOrEqualTo(18));
      expect(usage.fileCount, lessThanOrEqualTo(3));
    }
    await service.writeMetadata(
      namespaceId: 'n',
      sessionId: 's',
      key: 'catalog',
      value: {'images': []},
    );
    expect((await service.getUsage()).fileCount, 3);
    await service.clearNamespace('n');
    expect(
      await service.readMetadata(
        namespaceId: 'n',
        sessionId: 's',
        key: 'catalog',
      ),
      isNull,
    );
  });

  test('缓存按 Gateway 空间和会话隔离并校验 SHA256', () async {
    final service = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
    );
    final bytes = [1, 2, 3, 4];
    final hash = sha256.convert(bytes).toString();

    final first = await service.putBytes(
      namespaceId: 'space-a',
      sessionId: 'session-1',
      sha256Value: hash,
      mimeType: 'image/png',
      bytes: bytes,
    );
    final second = await service.putBytes(
      namespaceId: 'space-b',
      sessionId: 'session-1',
      sha256Value: hash,
      mimeType: 'image/png',
      bytes: bytes,
    );

    expect(first.path, isNot(second.path));
    expect(
      await service.find(
        namespaceId: 'space-a',
        sessionId: 'session-1',
        sha256Value: hash,
        mimeType: 'image/png',
      ),
      isNotNull,
    );
  });

  test('缓存损坏后会删除并返回未命中', () async {
    final service = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
    );
    final bytes = [5, 6, 7, 8];
    final hash = sha256.convert(bytes).toString();
    final file = await service.putBytes(
      namespaceId: 'space-a',
      sessionId: 'session-1',
      sha256Value: hash,
      mimeType: 'image/png',
      bytes: bytes,
    );
    await file.writeAsBytes([9, 9, 9], flush: true);

    final cached = await service.find(
      namespaceId: 'space-a',
      sessionId: 'session-1',
      sha256Value: hash,
      mimeType: 'image/png',
    );

    expect(cached, isNull);
    expect(await file.exists(), isFalse);
  });

  test('prune 会删除过期文件并按最久未使用限制容量', () async {
    final now = DateTime(2026, 7, 16, 12);
    final service = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
      maxBytes: 8,
      maxAge: const Duration(days: 30),
      clock: () => now,
    );
    final oldBytes = [1, 1, 1, 1];
    final oldHash = sha256.convert(oldBytes).toString();
    final oldFile = await service.putBytes(
      namespaceId: 'space-a',
      sessionId: 'session-1',
      sha256Value: oldHash,
      mimeType: 'image/png',
      bytes: oldBytes,
      pruneAfterWrite: false,
    );
    await oldFile.setLastModified(now.subtract(const Duration(days: 31)));

    final firstBytes = [2, 2, 2, 2, 2, 2];
    final firstHash = sha256.convert(firstBytes).toString();
    final firstFile = await service.putBytes(
      namespaceId: 'space-a',
      sessionId: 'session-1',
      sha256Value: firstHash,
      mimeType: 'image/png',
      bytes: firstBytes,
      pruneAfterWrite: false,
    );
    await firstFile.setLastModified(now.subtract(const Duration(hours: 2)));

    final secondBytes = [3, 3, 3, 3, 3, 3];
    final secondHash = sha256.convert(secondBytes).toString();
    final secondFile = await service.putBytes(
      namespaceId: 'space-a',
      sessionId: 'session-1',
      sha256Value: secondHash,
      mimeType: 'image/png',
      bytes: secondBytes,
      pruneAfterWrite: false,
    );
    await secondFile.setLastModified(now.subtract(const Duration(hours: 1)));

    await service.prune();

    expect(await oldFile.exists(), isFalse);
    expect(await firstFile.exists(), isFalse);
    expect(await secondFile.exists(), isTrue);
  });

  test('clearNamespace 只清理指定 Gateway 空间', () async {
    final service = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
    );
    final bytes = [4, 4, 4, 4];
    final hash = sha256.convert(bytes).toString();
    final first = await service.putBytes(
      namespaceId: 'space-a',
      sessionId: 'session-1',
      sha256Value: hash,
      mimeType: 'image/png',
      bytes: bytes,
    );
    final second = await service.putBytes(
      namespaceId: 'space-b',
      sessionId: 'session-1',
      sha256Value: hash,
      mimeType: 'image/png',
      bytes: bytes,
    );

    await service.clearNamespace('space-a');

    expect(await first.exists(), isFalse);
    expect(await second.exists(), isTrue);
  });

  test('统计缓存大小文件数并支持全部清理', () async {
    final service = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
    );
    final firstBytes = [1, 2, 3];
    final secondBytes = [4, 5, 6, 7];
    await service.putBytes(
      namespaceId: 'space-a',
      sessionId: 'session-1',
      sha256Value: sha256.convert(firstBytes).toString(),
      mimeType: 'image/png',
      bytes: firstBytes,
    );
    await service.putBytes(
      namespaceId: 'space-b',
      sessionId: 'session-2',
      sha256Value: sha256.convert(secondBytes).toString(),
      mimeType: 'image/png',
      bytes: secondBytes,
    );

    final allUsage = await service.getUsage();
    final namespaceUsage = await service.getUsage(namespaceId: 'space-a');
    expect(allUsage.bytes, 7);
    expect(allUsage.fileCount, 2);
    expect(namespaceUsage.bytes, 3);
    expect(namespaceUsage.fileCount, 1);

    await service.clearAll();

    expect((await service.getUsage()).fileCount, 0);
  });
}
