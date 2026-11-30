import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_text_file_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/screens/reply_preview_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/pi_historical_diff.dart';
import 'package:remote_vibecoding_mobile/models/reply_html.dart';
import 'package:remote_vibecoding_mobile/models/reply_text_style.dart';
import 'package:remote_vibecoding_mobile/widgets/assistant_message_content.dart';
import 'package:remote_vibecoding_mobile/widgets/reply_code_block.dart';
import 'support/code_reader_test_support.dart';

final sample =
    jsonDecode(
          File('../../tests/fixtures/rich-replies.json').readAsStringSync(),
        )
        as Map;

Future<void> showReply(
  WidgetTester tester,
  String text, {
  bool complete = true,
  bool truncated = false,
  bool dark = false,
}) {
  return tester.pumpWidget(
    MaterialApp(
      theme: dark ? ThemeData.dark() : ThemeData.light(),
      home: Scaffold(
        body: SingleChildScrollView(
          child: AssistantMessageContent(
            message: ChatMessageModel(
              id: 'id',
              type: 'assistant',
              timestamp: '',
              text: text,
              isComplete: complete,
              isTextTruncated: truncated,
            ),
            foregroundColor: dark ? Colors.white : Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
          ),
        ),
      ),
    ),
  );
}

Iterable<(String, TextStyle)> segments(
  InlineSpan span, [
  TextStyle inherited = const TextStyle(),
]) sync* {
  if (span is! TextSpan) return;
  final style = inherited.merge(span.style);
  if (span.text != null) yield (span.text!, style);
  for (final child in span.children ?? const <InlineSpan>[]) {
    yield* segments(child, style);
  }
}

void main() {
  testWidgets('中文断句的双星号只加粗指定正文，不改选中或复制的文字', (tester) async {
    for (final entry
        in (sample['strongBoundaries'] as List).cast<List<Object?>>()) {
      final source = entry[0] as String;
      await showReply(tester, source);
      final widget = tester.widget<SelectableText>(find.byType(SelectableText));
      final parts = segments(widget.textSpan ?? TextSpan(text: widget.data));
      final bold = <String>[];
      var wasBold = false;
      for (final (text, style) in parts) {
        if (text.isEmpty) continue;
        final isBold = style.fontWeight == FontWeight.bold;
        if (isBold && wasBold) {
          bold[bold.length - 1] += text;
        } else if (isBold) {
          bold.add(text);
        }
        wasBold = isBold;
      }
      expect(bold, entry[2], reason: source);
      expect(parts.map((part) => part.$1).join(), entry[1], reason: source);
    }
  });
  testWidgets('等宽字形在强调里和独立代码块中分别继承正确字重', (tester) async {
    await showReply(tester, '**`inside`** 与 `outside`\n\n```text\nblock\n```');
    final styles = {
      for (final w in tester.widgetList<SelectableText>(
        find.byType(SelectableText),
      ))
        for (final (text, style) in segments(
          w.textSpan ?? TextSpan(text: w.data),
        ))
          text: style,
    };
    for (final label in ['inside', 'outside', 'block']) {
      expect(styles[label]?.fontFamily, 'JetBrainsMono', reason: label);
      expect(styles[label]?.fontFamilyFallback, const ['monospace'], reason: label);
    }
    expect(styles['inside']?.fontWeight, FontWeight.bold);
    expect(styles['outside']?.fontWeight, styles[' 与 ']?.fontWeight);
    expect(styles['block']?.fontWeight, styles['outside']?.fontWeight);
  });
  for (final dark in [false, true]) {
    testWidgets('共享样例在窄屏保留颜色、嵌套、提醒、代码和表格对齐 dark=$dark', (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 920));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await showReply(tester, sample['mixed'], dark: dark);
      expect(tester.takeException(), isNull);
      expect(find.text('发布检查'), findsOneWidget);
      expect(find.byIcon(Icons.check_box), findsOneWidget);
      expect(find.byIcon(Icons.warning_amber), findsOneWidget);
      final spans = tester
          .widgetList<SelectableText>(find.byType(SelectableText))
          .expand((w) => segments(w.textSpan ?? TextSpan(text: w.data)))
          .toList();
      final warning = spans.firstWhere((s) => s.$1 == '警告').$2;
      final theme = dark ? ThemeData.dark() : ThemeData.light();
      expect(
        warning.color,
        readableReplyColor(const Color(0xffb3261e), theme.colorScheme.surface),
      );
      expect(warning.fontWeight, FontWeight.bold);
      expect(
        spans.any(
          (s) =>
              s.$1.contains('结果') &&
              s.$2.fontWeight == FontWeight.bold &&
              s.$2.fontStyle == FontStyle.italic,
        ),
        isTrue,
      );
      expect(
        spans.any((s) => s.$1 == '待核对' && s.$2.backgroundColor != null),
        isTrue,
      );
      expect(find.text('A | B'), findsOneWidget);
      final code = tester.widget<ReplyCodeBlock>(find.byType(ReplyCodeBlock));
      expect(code.highlight, 'json');
      expect(code.source, '{"ok":true}');
      final literal = tester.widget<SelectableText>(
        find.widgetWithText(SelectableText, '**原样**'),
      );
      expect(literal.textAlign, TextAlign.right);
      await showReply(
        tester,
        '|一|二|三|四|\n|---|---|---|---|\n|1|2|3|4|',
        dark: dark,
      );
      final scroll = tester.state<ScrollableState>(
        find
            .ancestor(of: find.byType(Table), matching: find.byType(Scrollable))
            .first,
      );
      expect(scroll.position.axis, Axis.horizontal);
      expect(scroll.position.maxScrollExtent, greaterThan(0));
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('代码复制不改变空白或解析其中的标记', (tester) async {
    String? copied;
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        copied = (call.arguments as Map)['text'] as String;
      }
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
    await showReply(tester, '```text\n  **原样** <mark> &amp;\n\n```');
    await tester.tap(find.byTooltip('复制代码'));
    await tester.pump();
    expect(copied, '  **原样** <mark> &amp;\n');
    await tester.pump(const Duration(seconds: 4));
  });
  testWidgets('网页预览仅提供给完成文档和闭合围栏', (tester) async {
    final full = sample['fullHtml'] as String;
    for (final source in [full, '说明\n\n```html\n$full\n```']) {
      await showReply(tester, source, complete: false);
      expect(find.byTooltip('网页预览'), findsNothing);
      await showReply(tester, source, truncated: true);
      expect(find.byTooltip('网页预览'), findsNothing);
      await showReply(tester, source);
      expect(find.byTooltip('网页预览'), findsOneWidget);
    }
    for (final source in [
      sample['fragment'],
      sample['partialHtml'],
      '```html\n$full',
      '```text\n$full\n```',
    ]) {
      await showReply(tester, source);
      expect(find.byTooltip('网页预览'), findsNothing);
    }
  });
  test('模型源码仅作为编码数据进入两端共用的离线预览模板', () {
    final page = buildReplyPreviewHtml(sample['previewPolicy']);
    expect(page, contains("default-src 'none'"));
    expect(page, contains('iframe sandbox=""'));
    expect(page, isNot(contains('outside.invalid')));
    expect(page, contains(base64.encode(utf8.encode(sample['previewPolicy']))));
    expect(() => buildReplyPreviewHtml('a' * 262145), throwsFormatException);
  });
  testWidgets('已读取的 HTML 文件按需打开，无 WebView 时仍能返回源码', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: WorkspaceTextFileViewerScreen(
          document: RemoteDocumentModel(
            title: 'report',
            markdown: sample['fullHtml'],
            sourceUrl: 'workspace://report.html',
          ),
          path: 'reports/report.html',
        ),
      ),
    );
    await settleCodeReader(tester);
    expect(find.byType(ReplyPreviewScreen), findsNothing);
    await tester.tap(find.byTooltip('网页预览'));
    await tester.pumpAndSettle();
    expect(find.byType(ReplyPreviewScreen), findsOneWidget);
    expect(find.text('无法预览此网页，请查看源码。'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
  });
  test('时间线不能把截断的 HTML 重新标成可预览', () {
    final item = AgentTimelineItem.fromJson({
      'itemId': 'html',
      'kind': 'assistant-message',
      'status': 'completed',
      'text': sample['fullHtml'],
      'contentRefs': {
        'text': {'contentRef': 'long-html'},
      },
    });
    final message = const AgentTimelineMessageMapper().mapTimelineItems([
      item,
    ]).single;
    expect(message.isTextTruncated, isTrue);
    expect(message.contentRef, 'long-html');
  });
  testWidgets('仅完整读取的助手正文页启用富文本', (tester) async {
    for (final omitted in [0, 10]) {
      await tester.pumpWidget(
        MaterialApp(
          home: PiHistoricalDiffPage(
            key: ValueKey(omitted),
            contentRef: 'answer',
            path: '',
            isDiff: false,
            load: (ref, offset) async => {
              'contentRef': ref,
              'startByte': 0,
              'endByte': 20,
              'totalBytes': 20 + omitted,
              'omittedBytes': omitted,
              'text': '# 标题',
            },
            completeContentBuilder: (text) => Text('完整：$text'),
          ),
        ),
      );
      await settleCodeReader(tester);
      expect(
        find.text('完整：# 标题'),
        omitted == 0 ? findsOneWidget : findsNothing,
      );
    }
  });
  testWidgets('不认识的 HTML 块和超限表格保留源码', (tester) async {
    const html = '<div>示例</div>';
    await showReply(tester, html);
    expect(find.text(html), findsOneWidget);
    final large = '|${'列|' * 70}\n|---|---|\n|1|2|';
    await showReply(tester, large);
    expect(find.text(large), findsOneWidget);
    expect(find.byType(Table), findsNothing);
  });
}
