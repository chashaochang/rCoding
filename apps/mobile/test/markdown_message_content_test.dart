import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'support/code_reader_test_support.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_text_file_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_image_preview.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_external_link_chip.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';

void main() {
  setUpAll(() async {
    // 单例的串行队列需在真实事件循环初始化，不能遗留在上一用例的虚拟时钟中。
    await GeneratedImageCacheService.instance.readMetadata(
      namespaceId: 'markdown-tests',
      sessionId: 'initialization',
      key: 'initialization',
    );
  });

  testWidgets('MarkdownMessageContent 正常渲染基础 Markdown 内容', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '# 标题\n\n正文 **重点**',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
          ),
        ),
      ),
    );

    expect(find.text('标题'), findsOneWidget);
    expect(find.textContaining('正文'), findsOneWidget);
  });

  testWidgets('MarkdownMessageContent 默认使用内置 JetBrainsMono 等宽代码字体', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '`print(1)`',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
          ),
        ),
      ),
    );

    final markdown = tester.widget<MarkdownMessageContent>(
      find.byType(MarkdownMessageContent),
    );
    expect(markdown.codeFontFamily, 'JetBrainsMono');
    expect(markdown.codeFontFamilyFallback, const ['monospace']);
  });

  testWidgets('MarkdownMessageContent 渲染 Markdown 图片', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '![结果图](images/result.png)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: const AuthConfig(
              baseUrl: 'https://code.example.com',
              username: 'admin',
              token: 'token-1',
            ),
            sessionId: 'session-1',
          ),
        ),
      ),
    );

    expect(find.byType(ChatImagePreview), findsOneWidget);
  });

  testWidgets('Markdown 绝对路径图片先通过 Gateway 解析后预览', (tester) async {
    // 索引会落盘，隔离缓存以保证每次都验证首次 Gateway 解析。
    final cacheRoot = Directory.systemTemp.createTempSync(
      'markdown-image-test-',
    );
    addTearDown(() => cacheRoot.deleteSync(recursive: true));
    await IOOverrides.runZoned(() async {
      final api = _FakeSessionFileGatewayApi();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MarkdownMessageContent(
              text: '![战绩图](/workspace/reports/dota-result.PNG)',
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey,
              quoteAccentColor: Colors.blue,
              gatewayConfig: _config,
              sessionId: 'session-1',
              namespaceId: 'space-1',
              gatewayApi: api,
            ),
          ),
        ),
      );

      // 磁盘 IO 使用真实事件循环；只 pump 两帧无法等待索引读写完成。
      for (
        var attempt = 0;
        attempt < 100 && find.byType(ChatImagePreview).evaluate().isEmpty;
        attempt++
      ) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 20)),
        );
        await tester.pump();
      }

      expect(api.resolvedHref, '/workspace/reports/dota-result.PNG');
      final preview = tester.widget<ChatImagePreview>(
        find.byType(ChatImagePreview),
      );
      expect(preview.source.displayLabel, '战绩图');
      expect(
        preview.source.uri.toString(),
        'https://code.example.com/sessions/session-1/images?path=reports%2Fdota-result.PNG',
      );
    }, getSystemTempDirectory: () => cacheRoot);
  });

  testWidgets('Markdown Base64 Data URL 直接渲染内存图片', (tester) async {
    const pngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '![内联图](data:image/png;base64,$pngBase64)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
          ),
        ),
      ),
    );

    final preview = tester.widget<ChatImagePreview>(
      find.byType(ChatImagePreview),
    );
    expect(preview.source.bytes, isNotEmpty);
    expect(preview.source.mimeType, 'image/png');
  });

  testWidgets('本地绝对路径通过 Gateway 进入只读文件页', (tester) async {
    final api = _FakeSessionFileGatewayApi();
    var externalOpenCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[本地文件](/workspace/lib/main.dart:12)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
            gatewayApi: api,
            externalLinkOpener: (uri) async {
              externalOpenCount += 1;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('本地文件'));
    await settleCodeReader(tester);

    expect(api.resolvedHref, '/workspace/lib/main.dart:12');
    expect(api.previewedPath, 'lib/main.dart');
    expect(externalOpenCount, 0);
    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
    expect(find.text('void main() {}'), findsOneWidget);
  });

  testWidgets('HTTP 链接保持交给系统外部打开', (tester) async {
    Uri? openedUri;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[官网](https://example.com/docs)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkOpener: (uri) async {
              openedUri = uri;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('官网'));
    await tester.pump();
    expect(openedUri, Uri.parse('https://example.com/docs'));
  });

  testWidgets('外部链接显示站点胶囊与 favicon 并保持点击行为', (tester) async {
    Uri? openedUri;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[OpenAI 文档](https://www.openai.com/docs)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkOpener: (uri) async {
              openedUri = uri;
            },
            externalLinkFaviconBuilder: (context, uri) => ColoredBox(
              key: ValueKey('fake-favicon-${uri.host}'),
              color: Colors.green,
            ),
          ),
        ),
      ),
    );

    expect(find.byType(MarkdownExternalLinkChip), findsOneWidget);
    expect(find.text('OpenAI 文档'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('fake-favicon-www.openai.com')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('markdown-link-fallback-openai.com')),
      findsOneWidget,
    );

    await tester.tap(find.byType(MarkdownExternalLinkChip));
    await tester.pump();
    expect(openedUri, Uri.parse('https://www.openai.com/docs'));
  });

  testWidgets('外部链接胶囊不会保留被拆分的重复链接文本', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text:
                '[下载 **rCoding 测试 APK**](https://dl.rcodex.org/rcodex/test.apk)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkFaviconBuilder: (context, uri) => const SizedBox(),
          ),
        ),
      ),
    );

    expect(find.byType(MarkdownExternalLinkChip), findsOneWidget);
    expect(find.text('下载 rCoding 测试 APK'), findsOneWidget);
    final renderedOccurrences = <String>[
      ...tester
          .widgetList<RichText>(find.byType(RichText))
          .map((widget) => widget.text.toPlainText()),
      ...tester
          .widgetList<SelectableText>(find.byType(SelectableText))
          .map((widget) => widget.data ?? widget.textSpan?.toPlainText() ?? ''),
    ].where((value) => value.contains('rCoding 测试 APK'));
    expect(renderedOccurrences, hasLength(1));
  });

  testWidgets('每条 Markdown 消息最多加载 12 个唯一站点 favicon', (tester) async {
    final links = List.generate(
      13,
      (index) => '[站点 $index](https://docs-$index.example.com/page)',
    ).join(' ');
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: MarkdownMessageContent(
              text: links,
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey,
              quoteAccentColor: Colors.blue,
              externalLinkFaviconBuilder: (context, uri) => const SizedBox(),
            ),
          ),
        ),
      ),
    );

    expect(find.byType(MarkdownExternalLinkChip), findsNWidgets(13));
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget.key is ValueKey<String> &&
            (widget.key! as ValueKey<String>).value.startsWith(
              'markdown-link-favicon-',
            ),
      ),
      findsNWidgets(12),
    );
  });

  testWidgets('不安全站点使用通用图标且长链接在窄屏不溢出', (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Padding(
            padding: const EdgeInsets.all(20),
            child: MarkdownMessageContent(
              text:
                  '[这是一个用于验证窄屏省略效果的非常非常长的内部参考链接标题](http://gateway.local/reference)',
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey,
              quoteAccentColor: Colors.blue,
              externalLinkFaviconBuilder: (context, uri) => const SizedBox(),
            ),
          ),
        ),
      ),
    );

    expect(find.byType(MarkdownExternalLinkChip), findsOneWidget);
    expect(
      find.byKey(const ValueKey('markdown-link-fallback-gateway.local')),
      findsOneWidget,
    );
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget.key is ValueKey<String> &&
            (widget.key! as ValueKey<String>).value.startsWith(
              'markdown-link-favicon-',
            ),
      ),
      findsNothing,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('缺少会话配置时本地路径不会交给外部应用', (tester) async {
    var externalOpenCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[本地文件](/workspace/lib/main.dart)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkOpener: (uri) async {
              externalOpenCount += 1;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('本地文件'));
    await tester.pump();
    expect(externalOpenCount, 0);
    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    await tester.pump(AppToast.errorDuration);
  });

  testWidgets('不可预览文件通过 Gateway 下载并保存单个文件', (tester) async {
    final api = _FakeSessionFileGatewayApi(previewUnavailable: true);
    String? savedName;
    File? savedFile;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[压缩包](dist/archive.zip)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
            gatewayApi: api,
            fileSaver: (fileName, file) async {
              savedName = fileName;
              savedFile = file;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('压缩包'));
    await tester.pumpAndSettle();
    expect(api.downloadedPath, 'dist/archive.zip');
    expect(savedName, 'archive.zip');
    expect(savedFile?.path, 'fake-download.zip');
    await tester.pump(AppToast.defaultDuration);
  });

  testWidgets('本地图片链接直接进入图片预览且不会触发文件保存', (tester) async {
    final api = _FakeSessionFileGatewayApi();
    ChatImageSourceModel? previewSource;
    var saveCalls = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[查看 Dota 2 战绩效果图](/workspace/reports/dota-result.PNG)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
            namespaceId: 'space-1',
            gatewayApi: api,
            imagePreviewOpener: (source) async {
              previewSource = source;
            },
            fileSaver: (fileName, bytes) async {
              saveCalls += 1;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('查看 Dota 2 战绩效果图'));
    await tester.pumpAndSettle();

    expect(api.resolvedHref, '/workspace/reports/dota-result.PNG');
    expect(api.previewedPath, isNull);
    expect(api.downloadedPath, isNull);
    expect(saveCalls, 0);
    expect(previewSource, isNotNull);
    expect(previewSource!.displayLabel, 'dota-result.PNG');
    expect(previewSource!.namespaceId, 'space-1');
    expect(
      previewSource!.uri.toString(),
      'https://code.example.com/sessions/session-1/images?path=reports%2Fdota-result.PNG',
    );
    expect(previewSource!.headers, {'Authorization': 'Bearer token-1'});
  });
}

const _config = AuthConfig(
  baseUrl: 'https://code.example.com',
  username: 'admin',
  token: 'token-1',
);

class _FakeSessionFileGatewayApi extends GatewayApi {
  _FakeSessionFileGatewayApi({this.previewUnavailable = false});

  final bool previewUnavailable;
  String? resolvedHref;
  String? previewedPath;
  String? downloadedPath;

  @override
  Future<SessionFileLinkModel> resolveSessionFileLink(
    AuthConfig config, {
    required String sessionId,
    required String href,
  }) async {
    resolvedHref = href;
    final rawPath = href.contains('archive.zip')
        ? 'dist/archive.zip'
        : href.toLowerCase().contains('dota-result.png')
        ? 'reports/dota-result.PNG'
        : 'lib/main.dart';
    return SessionFileLinkModel(
      relativePath: rawPath,
      displayName: rawPath.split('/').last,
      size: 16,
      modifiedAt: '2026-07-26T08:00:00.000Z',
      line: 12,
    );
  }

  @override
  Future<RemoteDocumentModel> fetchSessionTextFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
  }) async {
    previewedPath = path;
    if (previewUnavailable) {
      throw const SessionFilePreviewUnavailableException('无法预览');
    }
    return const RemoteDocumentModel(
      title: 'main.dart',
      markdown: 'void main() {}',
      sourceUrl: 'workspace://lib/main.dart',
    );
  }

  @override
  Future<DownloadedSessionFile> downloadSessionFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) async {
    downloadedPath = path;
    return DownloadedSessionFile(File('fake-download.zip'));
  }
}
