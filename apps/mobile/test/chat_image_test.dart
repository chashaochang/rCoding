import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/models/generated_chat_image.dart';

void main() {
  const config = AuthConfig(
    baseUrl: 'https://code.example.com',
    username: 'admin',
    token: 'token-1',
  );

  test('公网图片 URL 直接预览且不附加鉴权头', () {
    final source = ChatImageSourceModel.fromSource(
      source: 'https://cdn.example.com/result.png',
      displayLabel: 'result',
      config: config,
      sessionId: 'session-1',
    );

    expect(source.canPreview, isTrue);
    expect(source.uri.toString(), 'https://cdn.example.com/result.png');
    expect(source.headers, isEmpty);
  });

  test('工作区相对图片路径会转为 Gateway 会话图片代理', () {
    final source = ChatImageSourceModel.fromSource(
      source: 'images/result.png',
      displayLabel: 'result',
      config: config,
      sessionId: 'session-1',
    );

    expect(source.canPreview, isTrue);
    expect(
      source.uri.toString(),
      'https://code.example.com/sessions/session-1/images?path=images%2Fresult.png',
    );
    expect(source.headers, {'Authorization': 'Bearer token-1'});
  });

  test('绝对路径不会在 App 侧直接预览', () {
    final source = ChatImageSourceModel.fromSource(
      source: '/data/project/result.png',
      config: config,
      sessionId: 'session-1',
    );

    expect(source.canPreview, isFalse);
    expect(source.uri, isNull);
    expect(
      requiresSessionImageLinkResolution('/data/project/result.png'),
      isTrue,
    );
    expect(
      requiresSessionImageLinkResolution('file:///data/project/result.png'),
      isTrue,
    );
    expect(
      requiresSessionImageLinkResolution(r'C:\project\result.png'),
      isTrue,
    );
    expect(requiresSessionImageLinkResolution('images/result.png'), isFalse);
  });

  test('受支持的 Base64 Data URL 会解码为内存图片', () {
    const pngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    final source = ChatImageSourceModel.fromSource(
      source: 'data:image/png;base64,$pngBase64',
      displayLabel: '内联结果图',
      config: config,
      sessionId: 'session-1',
      namespaceId: 'space-1',
    );

    expect(source.canPreview, isTrue);
    expect(source.uri, isNull);
    expect(source.bytes, isNotEmpty);
    expect(source.bytes!.take(8), [137, 80, 78, 71, 13, 10, 26, 10]);
    expect(source.mimeType, 'image/png');
    expect(source.displayLabel, '内联结果图');
    expect(source.cacheEligible, isTrue);
    expect(source.originalSource, startsWith('data:image/png;sha256,'));
  });

  test('Base64 Data URL 会拒绝不支持的格式和超限数据', () {
    final oversizedPayload = List.filled(13_981_017, 'A').join();
    final unsupported = ChatImageSourceModel.fromSource(
      source: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      config: config,
      sessionId: 'session-1',
    );
    final oversized = ChatImageSourceModel.fromSource(
      source: 'data:image/png;base64,$oversizedPayload',
      config: config,
      sessionId: 'session-1',
    );

    expect(unsupported.canPreview, isFalse);
    expect(oversized.canPreview, isFalse);
  });

  test('会话图片路径识别支持常见格式并忽略大小写', () {
    expect(isSupportedChatImagePath('reports/dota-result.PNG'), isTrue);
    expect(isSupportedChatImagePath('images/result.jpeg#preview'), isTrue);
    expect(isSupportedChatImagePath('images/result.webp?raw=1'), isTrue);
    expect(isSupportedChatImagePath('dist/archive.zip'), isFalse);
    expect(isSupportedChatImagePath('docs/image.png.txt'), isFalse);
  });

  test('实时生成图片会解析 Base64 并保留缓存身份', () {
    final source = ChatImageSourceModel.fromGeneratedImage(
      image: const GeneratedChatImageModel(
        imageId: 'image-1',
        sha256:
            '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
        mimeType: 'image/png',
        byteSize: 4,
        relativePath: '.rcodex/generated-images/session-1/a.png',
        historyAvailable: true,
        base64: 'AQIDBA==',
      ),
      namespaceId: 'space-1',
      sessionId: 'session-1',
      config: config,
    );

    expect(source.bytes, [1, 2, 3, 4]);
    expect(source.cacheEligible, isTrue);
    expect(source.canPreview, isTrue);
    expect(source.uri, isNotNull);
  });

  test('仅有历史元数据时仍可从本地缓存恢复', () {
    final source = ChatImageSourceModel.fromGeneratedImage(
      image: const GeneratedChatImageModel(
        imageId: 'image-1',
        sha256:
            'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        mimeType: 'image/png',
        byteSize: 4,
        relativePath: '',
        historyAvailable: false,
      ),
      namespaceId: 'space-1',
      sessionId: 'session-1',
      config: config,
    );

    expect(source.bytes, isNull);
    expect(source.uri, isNull);
    expect(source.cacheEligible, isTrue);
    expect(source.canPreview, isTrue);
  });
}
