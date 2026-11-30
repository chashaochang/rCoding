import 'dart:async';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/session_image_source_resolver.dart';
import 'package:remote_vibecoding_mobile/services/session_image_catalog.dart';

const _config = AuthConfig(
  baseUrl: 'https://gateway.example',
  username: 'test',
  token: 'one',
);

class _Api extends GatewayApi {
  int requests = 0;
  bool offline = false;
  String? worktreePath;
  Completer<void>? pending;
  @override
  Future<SessionFileLinkModel> resolveSessionFileLink(
    AuthConfig config, {
    required String sessionId,
    required String href,
  }) async {
    requests++;
    await pending?.future;
    if (offline) throw StateError('offline');
    return SessionFileLinkModel.fromJson({
      'relativePath': 'images/a.png',
      'displayName': 'a',
      'size': 2,
      'modifiedAt': '',
      'worktreePath': worktreePath,
    });
  }
}

void main() {
  test('跨工作目录图片下载和离线重开保留Gateway验证的工作目录', () async {
    final root = await Directory.systemTemp.createTemp('image-worktree-');
    addTearDown(() => root.delete(recursive: true));
    final api = _Api()..worktreePath = '/worktrees/feature';
    GeneratedImageCacheService cache() =>
        GeneratedImageCacheService(rootDirectoryProvider: () async => root);
    const item = SessionImageItem(
      key: '/worktrees/feature/images/a.png',
      source: '/worktrees/feature/images/a.png',
      label: '图片',
    );
    // 模拟234已经写入的旧索引，它遗漏worktreePath，必须重新向Gateway确认。
    await cache().writeMetadata(
      namespaceId: 'n',
      sessionId: 's',
      key: 'link:${imageConnectionIdentity(_config)}:${item.source}',
      value: {'relativePath': 'images/a.png', 'displayName': 'a'},
    );
    Future<Uri?> resolve() async => (await resolveSessionImageSource(
      item: item,
      config: _config,
      namespaceId: 'n',
      sessionId: 's',
      api: api,
      cache: cache(),
    )).uri;
    final uri = await resolve();
    expect(uri?.queryParameters['worktreePath'], '/worktrees/feature');
    expect(api.requests, 1);
    api.offline = true;
    expect(await resolve(), uri);
    expect(api.requests, 1);
  });

  test('绝对路径首次校验合并请求，重建缓存离线复用；凭据和会话隔离', () async {
    final root = await Directory.systemTemp.createTemp('image-link-');
    addTearDown(() => root.delete(recursive: true));
    final api = _Api();
    GeneratedImageCacheService cache() =>
        GeneratedImageCacheService(rootDirectoryProvider: () async => root);
    Future<SessionFileLinkModel> resolve({
      AuthConfig config = _config,
      String session = 's',
    }) => resolveSessionImageLink(
      source: '/workspace/images/a.png',
      config: config,
      sessionId: session,
      namespaceId: 'n',
      api: api,
      cache: cache(),
    );
    final results = await Future.wait([resolve(), resolve()]);
    expect(results.first.relativePath, 'images/a.png');
    expect(api.requests, 1);
    api.offline = true;
    expect((await resolve()).relativePath, 'images/a.png');
    expect(api.requests, 1);
    await expectLater(
      resolve(config: _config.copyWith(token: 'two')),
      throwsStateError,
    );
    await expectLater(resolve(session: 'another'), throwsStateError);
    expect(api.requests, 3);
  });

  test('磁盘不可用仍由Gateway校验路径，缓存失败不影响预览', () async {
    final api = _Api();
    final result = await resolveSessionImageLink(
      source: '/workspace/a.png',
      config: _config,
      sessionId: 's',
      api: api,
      cache: GeneratedImageCacheService(
        rootDirectoryProvider: () async =>
            throw const FileSystemException('unavailable'),
      ),
    );
    expect(result.relativePath, 'images/a.png');
    expect(api.requests, 1);
  });
}
