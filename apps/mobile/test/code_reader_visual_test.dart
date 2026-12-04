import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/screens/session_file_diff_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'support/code_reader_test_support.dart';

void main() {
  setUpAll(() async {
    for (final entry in {
      'AlibabaPuHuiTi':
          'assets/fonts/alibaba-puhuiti-2/AlibabaPuHuiTi-2-55-Regular.ttf',
      'JetBrainsMono': 'assets/fonts/jetbrains-mono/JetBrainsMono-Regular.ttf',
      'MaterialIcons': 'fonts/MaterialIcons-Regular.otf',
    }.entries) {
      await (FontLoader(
        entry.key,
      )..addFont(rootBundle.load(entry.value))).load();
    }
  });
  for (final mode in [
    (name: 'light', width: 390.0, scale: 1.0, dark: false, english: false),
    (name: 'dark', width: 390.0, scale: 1.0, dark: true, english: false),
    (
      name: 'narrow-large',
      width: 320.0,
      scale: 2.0,
      dark: false,
      english: false,
    ),
    (name: 'narrow-dark', width: 320.0, scale: 2.0, dark: true, english: false),
    (
      name: 'english-large',
      width: 320.0,
      scale: 2.0,
      dark: false,
      english: true,
    ),
  ]) {
    testWidgets('代码阅读 ${mode.name} 两个视图无溢出', (tester) async {
      tester.view.physicalSize = Size(mode.width, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      AppText.setLocalePreset(
        mode.english ? AppLocalePreset.en : AppLocalePreset.zh,
      );
      addTearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
      final key = GlobalKey();
      await tester.pumpWidget(
        MaterialApp(
          theme: mode.dark
              ? AppThemeFactory.developerDark()
              : AppThemeFactory.professionalLight(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(mode.scale)),
            child: child!,
          ),
          home: RepaintBoundary(
            key: key,
            child: SessionFileDiffScreen(
              config: const AuthConfig(
                baseUrl: 'http://127.0.0.1:8787',
                username: 'test',
                token: 'test',
              ),
              sessionId: 'test',
              workspacePath: '/workspace',
              gatewayApi: _VisualApi(),
              file: const SessionChangedFileModel(
                path: 'lib/settings/code_reader.dart',
                status: 'modified',
                insertions: 3,
                deletions: 1,
                hasLargeDiff: false,
                summary: '',
                updatedAt: null,
              ),
            ),
          ),
        ),
      );
      await settleCodeReader(tester);
      for (final code in [false, true]) {
        if (code) {
          await tester.tap(find.text(AppText.currentCompact('当前代码')));
          await settleCodeReader(tester);
        }
        expect(tester.takeException(), isNull);
        final previewDir = Platform.environment['RCODING_CODE_REVIEW_DIR'];
        if (previewDir != null) {
          final boundary = tester.renderObject<RenderRepaintBoundary>(
            find.byKey(key),
          );
          await tester.runAsync(() async {
            final image = await boundary.toImage(pixelRatio: 2);
            final data = await image.toByteData(format: ui.ImageByteFormat.png);
            await Directory(previewDir).create(recursive: true);
            await File(
              '$previewDir/${mode.name}-${code ? 'code' : 'diff'}.png',
            ).writeAsBytes(data!.buffer.asUint8List());
            image.dispose();
          });
        }
        final horizontal = tester
            .widget<SingleChildScrollView>(
              find.byKey(const ValueKey('code-horizontal-scroll')),
            )
            .controller!;
        if (horizontal.position.maxScrollExtent > 0) {
          final visible = tester
              .getRect(find.byKey(const ValueKey('code-horizontal-scroll')))
              .intersect(
                tester.getRect(
                  find.byKey(const ValueKey('code-vertical-scroll')),
                ),
              );
          await tester.dragFrom(visible.center, const Offset(-140, 0));
          await tester.pumpAndSettle();
          expect(horizontal.offset, greaterThan(0));
        }
        expect(tester.takeException(), isNull);
      }
    });
  }
}

class _VisualApi extends GatewayApi {
  @override
  Future<SessionFileDiffChunkModel> fetchSessionFileDiff(
    AuthConfig config,
    String sessionId, {
    required String path,
    int cursor = 0,
  }) async => SessionFileDiffChunkModel(
    path: path,
    diff:
        '''diff --git a/lib/settings/code_reader.dart b/lib/settings/code_reader.dart
--- a/lib/settings/code_reader.dart
+++ b/lib/settings/code_reader.dart
@@ -8,7 +8,9 @@ class CodeReaderSettings {
   const CodeReaderSettings({
-    this.showLineNumbers = false,
+    this.showLineNumbers = true,
+    this.syntaxHighlight = true,
   });
${' '}
   final bool showLineNumbers;
+  final bool syntaxHighlight;
 }
''',
    cursor: 0,
    truncated: false,
    maxLines: 300,
  );

  @override
  Future<RemoteDocumentModel> fetchSessionTextFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
  }) async => RemoteDocumentModel(
    title: 'code_reader.dart',
    sourceUrl: '',
    markdown:
        '''import 'package:flutter/material.dart';

/// 会话文件的代码阅读设置。
/// 行号与复制的正文分别处理。
class CodeReaderSettings {
  const CodeReaderSettings({
    this.showLineNumbers = true,
    this.syntaxHighlight = true,
  });

  final bool showLineNumbers;
  final bool syntaxHighlight;

  String get title => '代码阅读';
}

${List.generate(210, (i) => 'const example$i = $i;').join('\n')}
''',
  );
}
