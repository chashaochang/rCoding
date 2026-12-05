import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';

void main() {
  testWidgets('Codex 成品文件引用显示文件名并通过 Gateway 下载', (tester) async {
    final api = _CitationGatewayApi();
    String? savedName;
    List<int>? savedBytes;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text:
                '成品：:codex-file-citation{path="/Users/example/projects/demo/output/release-deck.pptx" purpose="output"}',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
            gatewayApi: api,
            fileSaver: (fileName, file) async {
              savedName = fileName;
              savedBytes = file.readAsBytesSync();
              return true;
            },
          ),
        ),
      ),
    );

    final fileLink = find.textContaining('release-deck.pptx');
    expect(fileLink, findsOneWidget);
    expect(find.textContaining(':codex-file-citation'), findsNothing);

    await tester.tap(fileLink);
    await tester.pumpAndSettle();

    expect(
      api.resolvedHref,
      '/Users/example/projects/demo/output/release-deck.pptx',
    );
    expect(api.downloadedPath, 'output/release-deck.pptx');
    expect(savedName, 'release-deck.pptx');
    expect(savedBytes, [1, 2, 3]);
    await tester.pump(AppToast.defaultDuration);
  });
}

const _config = AuthConfig(
  baseUrl: 'https://code.example.com',
  username: 'admin',
  token: 'token-1',
);

class _CitationGatewayApi extends GatewayApi {
  String? resolvedHref;
  String? downloadedPath;

  @override
  Future<SessionFileLinkModel> resolveSessionFileLink(
    AuthConfig config, {
    required String sessionId,
    required String href,
  }) async {
    resolvedHref = href;
    return const SessionFileLinkModel(
      relativePath: 'output/release-deck.pptx',
      displayName: 'release-deck.pptx',
      size: 4694671,
      modifiedAt: '2026-08-12T07:34:55.000Z',
    );
  }

  @override
  Future<RemoteDocumentModel> fetchSessionTextFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
  }) async {
    throw const SessionFilePreviewUnavailableException('无法预览');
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
    final directory = Directory.systemTemp.createTempSync(
      'rcodex-citation-download-',
    );
    final file = File.fromUri(directory.uri.resolve('download.bin'));
    file.writeAsBytesSync([1, 2, 3]);
    onProgress?.call(3, 3);
    return DownloadedSessionFile(file, temporaryDirectory: directory);
  }
}
