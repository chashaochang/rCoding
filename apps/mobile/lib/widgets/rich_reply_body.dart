import 'dart:convert';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;
import '../l10n/app_text.dart';
import '../models/reply_strong_syntax.dart';
import '../models/reply_text_style.dart';
import '../models/reply_html.dart';
import 'codex_file_citation_syntax.dart';
import 'reply_code_block.dart';
import 'reply_markdown_ast.dart';
import 'reply_markdown_table.dart';

class RichReplyBody extends StatefulWidget {
  const RichReplyBody({
    super.key,
    required this.text,
    required this.styleSheet,
    required this.onTapLink,
    required this.builders,
    required this.sizedImageBuilder,
    required this.ink,
    required this.paper,
    required this.allowHtmlPreview,
  });
  final String text;
  final MarkdownStyleSheet styleSheet;
  final MarkdownTapLinkCallback onTapLink;
  final Map<String, MarkdownElementBuilder> builders;
  final MarkdownSizedImageBuilder sizedImageBuilder;
  final Color ink, paper;
  final bool allowHtmlPreview;
  @override
  State<RichReplyBody> createState() => _RichReplyBodyState();
}

class _RichReplyBodyState extends State<RichReplyBody>
    implements MarkdownBuilderDelegate {
  final _links = <TapGestureRecognizer>[];
  String? _lastText;
  List<md.Node>? _ast;
  md.Document? _document;
  void _clearLinks() {
    for (final l in _links) {
      l.dispose();
    }
    _links.clear();
  }

  @override
  void dispose() {
    _clearLinks();
    super.dispose();
  }

  @override
  GestureRecognizer createLink(String text, String? href, String title) {
    final r = TapGestureRecognizer()
      ..onTap = () => widget.onTapLink(text, href, title);
    _links.add(r);
    return r;
  }

  // 独立代码块没有可继承的行内父节点，显式合并正文字号、字重和颜色。
  TextStyle? _blockCodeStyle(MarkdownStyleSheet sheet) =>
      sheet.p?.merge(sheet.code) ?? sheet.code;

  @override
  TextSpan formatText(MarkdownStyleSheet styleSheet, String code) =>
      TextSpan(text: code, style: _blockCodeStyle(styleSheet));
  @override
  Widget build(BuildContext context) {
    _clearLinks();
    final text = widget.text,
        sheet = widget.styleSheet,
        dark = Theme.of(context).brightness == Brightness.dark;
    if (startsHtmlDocument(text)) {
      _ast = null;
      _document = null;
      _lastText = null;
      return ReplyCodeBlock(
        source: text,
        language: 'html',
        style: _blockCodeStyle(sheet),
        highlight: text.length <= 16384 ? 'xml' : null,
        preview: widget.allowHtmlPreview && completeHtmlDocument(text),
      );
    }
    try {
      // 每个气泡只缓存当前文本的一棵未着色语法树，主题、会话刷新或链接回调变化不触发重新解析。
      if (_lastText != text) {
        _lastText = text;
        _ast = null;
        _document = null;
        if (withinReplyBudget(text)) {
          _document = md.Document(
            extensionSet: md.ExtensionSet.gitHubWeb,
            encodeHtml: false,
            blockSyntaxes: [const ReplyFenceSyntax()],
            inlineSyntaxes: [
              CodexFileCitationSyntax(),
              ReplyStyleSyntax(),
              ReplyAsteriskSyntax(),
            ],
          );
          _ast = _document!.parseLines(const LineSplitter().convert(text));
        }
      }
      if (_ast == null) return SelectableText(text);
      final nodes = ReplyMarkdownAst(
        sheet,
        widget.ink,
        widget.paper,
        dark,
        _document!,
      ).convert(_ast!);
      final builders = {
        ...widget.builders,
        'rc-alert': _AlertBuilder(widget.paper),
        'pre': ReplyCodeBuilder(
          _blockCodeStyle(sheet),
          allowHtmlPreview: widget.allowHtmlPreview,
        ),
      };
      MarkdownBuilder newBuilder() => MarkdownBuilder(
        delegate: this,
        selectable: true,
        styleSheet: sheet,
        imageDirectory: null,
        sizedImageBuilder: widget.sizedImageBuilder,
        checkboxBuilder: null,
        bulletBuilder: null,
        paddingBuilders: {},
        fitContent: false,
        softLineBreak: true,
        listItemCrossAxisAlignment: MarkdownListItemCrossAxisAlignment.start,
        builders: builders,
      );
      // 表格和正文共用样式、链接回调；独立 visitor 不会清空外层正在构建的段落。
      late final tableBuilder = newBuilder();
      builders['section'] = ReplyTableBuilder(
        sheet,
        (table) => tableBuilder.build([table]).single as Table,
      );
      final blocks = newBuilder().build(nodes);
      return Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: blocks,
      );
    } on FormatException {
      return SelectableText(text);
    } on StackOverflowError {
      return SelectableText(text);
    }
  }
}

class _AlertBuilder extends MarkdownElementBuilder {
  _AlertBuilder(this.paper);
  final Color paper;
  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final alert = replyAlerts[element.textContent];
    if (alert == null) return null;
    final color = readableReplyColor(Color(0xff000000 | alert.$3), paper);
    return Text.rich(
      TextSpan(
        children: [
          WidgetSpan(
            alignment: PlaceholderAlignment.middle,
            child: Icon(alert.$2, size: 16, color: color),
          ),
          TextSpan(
            text: ' ${context.tr(alert.$1)}',
            style: TextStyle(color: color, fontWeight: FontWeight.bold),
          ),
        ],
      ),
    );
  }
}
