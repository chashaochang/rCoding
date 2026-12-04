import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/screens/document_viewer_screen.dart';

void main() {
  testWidgets('document viewer hides source url and renders content only', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: DocumentViewerScreen(
          document: RemoteDocumentModel(
            title: '更新说明',
            markdown: '本次优化了设置入口和文档阅读体验。',
            sourceUrl: 'https://example.com/releases/1.1.46.html',
          ),
        ),
      ),
    );

    expect(find.text('更新说明'), findsOneWidget);
    expect(find.text('本次优化了设置入口和文档阅读体验。'), findsOneWidget);
    expect(find.text('https://example.com/releases/1.1.46.html'), findsNothing);
  });

  testWidgets('document viewer removes duplicated first markdown heading', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: DocumentViewerScreen(
          document: RemoteDocumentModel(
            title: 'rCoding 1.1.47 更新说明',
            markdown:
                '# rCoding 1.1.47 更新说明\n\n发布时间：2026-05-24\n\n## 本次更新\n\n- 优化更新说明层级。',
            sourceUrl: '',
          ),
        ),
      ),
    );

    expect(find.text('rCoding 1.1.47 更新说明'), findsOneWidget);
    expect(find.text('发布时间：2026-05-24'), findsOneWidget);
    expect(find.text('本次更新'), findsOneWidget);
    expect(find.text('优化更新说明层级。'), findsOneWidget);
  });

  testWidgets('document viewer uses release notes title for latest page', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: DocumentViewerScreen(
          document: RemoteDocumentModel(
            title: 'latest.html',
            markdown: '发布时间：2026-06-16\n\n## 本次更新\n\n- 优化首页。',
            sourceUrl: 'https://code.rcodex.org/rcodex/releases/latest.html',
          ),
        ),
      ),
    );

    expect(find.text('更新说明'), findsOneWidget);
    expect(find.text('latest.html'), findsNothing);
    expect(find.text('优化首页。'), findsOneWidget);
  });
}
