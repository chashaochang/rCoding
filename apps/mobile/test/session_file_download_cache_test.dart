import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as path;
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_cache.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';

void main() {
  late Directory root;
  late DateTime now;
  late SessionFileDownloadCache cache;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('completed-download-test-');
    now = DateTime.utc(2026, 10, 23);
    cache = SessionFileDownloadCache(
      rootDirectoryProvider: () async => root,
      clock: () => now,
    );
  });
  tearDown(() async => root.delete(recursive: true));

  Future<DownloadedSessionFile> download([String content = 'test']) async {
    final directory = await root.createTemp('source-');
    final file = File(path.join(directory.path, 'app.hap'));
    await file.writeAsString(content);
    return DownloadedSessionFile(file, temporaryDirectory: directory);
  }

  Future<List<File>> entries() => root
      .list(recursive: true, followLinks: false)
      .where((entity) => entity is File && entity.path.endsWith('.download'))
      .cast<File>()
      .toList();

  test('首次无缓存，下载完成后归还不删除，下次点击复用同一完整文件', () async {
    final key = _key();
    expect(await cache.find(key), isNull);
    final source = await download();
    final retained = await cache.retain(key, source);
    expect(await retained.file.readAsString(), 'test');
    expect(await source.temporaryDirectory!.exists(), isFalse);
    await retained.dispose();
    await retained.dispose();
    final found = (await cache.find(key))!;
    expect(found.file.path, retained.file.path);
    expect(await found.file.readAsString(), 'test');
    await found.dispose();
    expect(await entries(), hasLength(1));
  });

  test('重建缓存服务后仍可命中，不依赖页面或进程内存记录', () async {
    final retained = await cache.retain(_key(), await download());
    await retained.dispose();
    final reopened = SessionFileDownloadCache(
      rootDirectoryProvider: () async => root,
      clock: () => now,
    );
    final found = (await reopened.find(_key()))!;
    expect(await found.file.readAsString(), 'test');
    await found.dispose();
  });

  test('新文件名、大小、修改时间都隔离，不会把旧包当新包', () async {
    final retained = await cache.retain(_key(), await download());
    await retained.dispose();
    for (final key in [
      _key(filePath: 'dist/new-app.hap'),
      _key(size: 5),
      _key(modifiedAt: '2026-10-23T01:00:00.000Z'),
    ]) {
      expect(await cache.find(key), isNull);
      expect(key.id, isNot(_key().id));
    }
  });

  test('连接、账号、凭据、命名空间、会话与工作树都隔离', () async {
    final retained = await cache.retain(_key(), await download());
    await retained.dispose();
    for (final key in [
      _key(config: _config.copyWith(baseUrl: 'https://other.example.com')),
      _key(config: _config.copyWith(username: 'other')),
      _key(config: _config.copyWith(token: 'other-secret')),
      _key(namespaceId: 'other-namespace'),
      _key(sessionId: 'other-session'),
      _key(worktreePath: '/workspace/other'),
    ]) {
      expect(await cache.find(key), isNull);
    }
    final names = (await entries()).map((file) => path.basename(file.path));
    expect(
      names.every(
        (name) => RegExp(r'^[0-9a-f]{64}[.]download$').hasMatch(name),
      ),
      isTrue,
    );
  });

  test('缓存被系统删除或长度损坏时不命中', () async {
    final retained = await cache.retain(_key(), await download());
    await retained.dispose();
    await retained.file.writeAsString('bad');
    expect(await cache.find(_key()), isNull);
    expect(await entries(), isEmpty);
    final next = await cache.retain(_key(), await download());
    await next.dispose();
    await next.file.delete();
    expect(await cache.find(_key()), isNull);
  });

  test('缺少版本、负长度或超出容量的文件保持原临时文件生命周期', () async {
    for (final key in [
      _key(modifiedAt: ''),
      _key(size: -1),
      _key(size: cache.maxBytes + 1),
    ]) {
      final source = await download();
      expect(await cache.retain(key, source), same(source));
      expect(await cache.find(key), isNull);
      await source.dispose();
      expect(await source.file.exists(), isFalse);
    }
    expect(await entries(), isEmpty);
  });

  test('下载长度与最新元数据不符时不登记缓存', () async {
    final source = await download('partial');
    expect(await cache.retain(_key(), source), same(source));
    expect(await cache.find(_key()), isNull);
    await source.dispose();
  });

  test('私有缓存目录不可用仍返回原文件，不阻断安装或保存', () async {
    final unavailable = SessionFileDownloadCache(
      rootDirectoryProvider: () async =>
          throw const FileSystemException('unavailable'),
    );
    expect(await unavailable.find(_key()), isNull);
    final source = await download();
    expect(await unavailable.retain(_key(), source), same(source));
    expect(await source.file.readAsString(), 'test');
    await source.dispose();
  });

  test('过期失效，命中会刷新保留时间', () async {
    final retained = await cache.retain(_key(), await download());
    await retained.dispose();
    now = now.add(const Duration(days: 6));
    final found = (await cache.find(_key()))!;
    await found.dispose();
    now = now.add(const Duration(days: 6));
    final refreshed = (await cache.find(_key()))!;
    await refreshed.dispose();
    now = now.add(const Duration(days: 8));
    expect(await cache.find(_key()), isNull);
    expect(await entries(), isEmpty);
  });

  test('容量与条数有界，按最近使用淘汰，借用中的文件不删除', () async {
    cache = SessionFileDownloadCache(
      rootDirectoryProvider: () async => root,
      clock: () => now,
      maxBytes: 8,
      maxFiles: 2,
    );
    final first = await cache.retain(_key(), await download());
    await first.dispose();
    now = now.add(const Duration(seconds: 1));
    final second = await cache.retain(
      _key(filePath: 'second.hap'),
      await download(),
    );
    now = now.add(const Duration(seconds: 1));
    final third = await cache.retain(
      _key(filePath: 'third.hap'),
      await download(),
    );
    expect(await first.file.exists(), isFalse);
    expect(await second.file.exists(), isTrue);
    expect(await third.file.exists(), isTrue);
    expect(await entries(), hasLength(2));
    // 两个槽位都在安装/保存使用中，不能超限缓存第四个文件。
    final fourth = await download();
    expect(
      await cache.retain(_key(filePath: 'fourth.hap'), fourth),
      same(fourth),
    );
    expect(await entries(), hasLength(2));
    await fourth.dispose();
    await second.dispose();
    await third.dispose();
  });

  test('过期清理不会删正在安装的包，多个借用均归还后才能淘汰', () async {
    cache = SessionFileDownloadCache(
      rootDirectoryProvider: () async => root,
      clock: () => now,
      maxFiles: 1,
    );
    final first = await cache.retain(_key(), await download());
    final another = (await cache.find(_key()))!;
    await first.dispose();
    now = now.add(const Duration(days: 8));
    final second = await download();
    expect(
      await cache.retain(_key(filePath: 'second.hap'), second),
      same(second),
    );
    expect(await another.file.exists(), isTrue);
    await another.dispose();
    final retained = await cache.retain(_key(filePath: 'second.hap'), second);
    expect(await first.file.exists(), isFalse);
    await retained.dispose();
  });

  test('清理只删除专属文件，不影响用户文件和未完成临时目录', () async {
    final retained = await cache.retain(_key(), await download());
    await retained.dispose();
    final unrelated = File(path.join(retained.file.parent.path, 'user.hap'));
    await unrelated.writeAsString('user-data');
    final partial = Directory(path.join(retained.file.parent.path, 'partial'));
    await partial.create();
    now = now.add(const Duration(days: 8));
    final next = await cache.retain(
      _key(filePath: 'new.hap'),
      await download(),
    );
    expect(await retained.file.exists(), isFalse);
    expect(await unrelated.readAsString(), 'user-data');
    expect(await partial.exists(), isTrue);
    await next.dispose();
  });

  test('单独按字节限额淘汰，访问过的旧条目比未访问条目保留更久', () async {
    cache = SessionFileDownloadCache(
      rootDirectoryProvider: () async => root,
      clock: () => now,
      maxBytes: 8,
    );
    final first = await cache.retain(_key(), await download());
    await first.dispose();
    now = now.add(const Duration(seconds: 1));
    final second = await cache.retain(
      _key(filePath: 'second.hap'),
      await download(),
    );
    await second.dispose();
    now = now.add(const Duration(seconds: 1));
    final touched = (await cache.find(_key()))!;
    await touched.dispose();
    final third = await cache.retain(
      _key(filePath: 'third.hap'),
      await download(),
    );
    expect(await first.file.exists(), isTrue);
    expect(await second.file.exists(), isFalse);
    expect(await entries(), hasLength(2));
    await third.dispose();
  });

  test('缓存不跟随符号链接，也不删除名字相似的用户文件', () async {
    final retained = await cache.retain(_key(), await download());
    await retained.dispose();
    final userFile = File(path.join(root.path, 'user-data'));
    await userFile.writeAsString('test');
    await retained.file.delete();
    await Link(retained.file.path).create(userFile.path);
    expect(await cache.find(_key()), isNull);
    final similar = File(
      path.join(retained.file.parent.path, '${_key().id}Xdownload'),
    );
    await similar.writeAsString('test');
    now = now.add(const Duration(days: 8));
    final next = await cache.retain(
      _key(filePath: 'next.hap'),
      await download(),
    );
    expect(await userFile.readAsString(), 'test');
    expect(await similar.readAsString(), 'test');
    expect(await Link(retained.file.path).exists(), isTrue);
    await next.dispose();
  });

  test('1GiB稀疏大包仅移动文件，缓存命中不读取文件正文', () async {
    const bytes = 1024 * 1024 * 1024;
    final source = await download();
    final handle = await source.file.open(mode: FileMode.write);
    await handle.truncate(bytes);
    await handle.close();
    final key = _key(size: bytes);
    final retained = await cache.retain(key, source);
    expect(await source.file.exists(), isFalse);
    expect(await retained.file.length(), bytes);
    await retained.dispose();
    final hit = (await cache.find(key))!;
    expect(hit.file.path, retained.file.path);
    expect(await hit.file.length(), bytes);
    await hit.dispose();
  });
}

const _config = AuthConfig(
  baseUrl: 'https://code.example.com',
  username: 'admin',
  token: 'private-token',
);

SessionFileDownloadCacheKey _key({
  AuthConfig config = _config,
  String sessionId = 'session-1',
  String namespaceId = 'namespace-1',
  String worktreePath = '/workspace/main',
  String filePath = 'dist/app.hap',
  int size = 4,
  String modifiedAt = '2026-10-23T00:00:00.000Z',
}) => SessionFileDownloadCacheKey(
  config: config,
  namespaceId: namespaceId,
  sessionId: sessionId,
  file: SessionFileLinkModel(
    relativePath: filePath,
    displayName: path.basename(filePath),
    worktreePath: worktreePath,
    size: size,
    modifiedAt: modifiedAt,
  ),
);
