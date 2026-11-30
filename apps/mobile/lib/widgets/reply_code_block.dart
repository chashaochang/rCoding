import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;
import '../l10n/app_text.dart';
import '../models/reply_html.dart';
import '../screens/reply_preview_screen.dart';
import '../services/code_syntax_highlighter.dart';
import 'app_toast.dart';
import 'code_page_content.dart' show codeScopeColor;
import 'reply_markdown_ast.dart' show ReplyCodeElement;

class ReplyCodeBuilder extends MarkdownElementBuilder {
  ReplyCodeBuilder(this.style, {required this.allowHtmlPreview});
  final TextStyle? style;
  final bool allowHtmlPreview;
  int _blocks = 0;
  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    if (element is! ReplyCodeElement) return null;
    final language = element.language, raw = element.source;
    final preview =
        allowHtmlPreview &&
        language == 'html' &&
        element.closed &&
        completeHtmlDocument(raw);
    final lang =
        codeLanguageForPath('x.$language') ??
        switch (language) {
          'javascript' ||
          'typescript' ||
          'python' ||
          'rust' ||
          'kotlin' ||
          'csharp' ||
          'markdown' => language,
          _ => null,
        };
    final allowHighlight = ++_blocks <= 12 && raw.length <= 16384;
    return ReplyCodeBlock(
      source: raw,
      language: language,
      highlight: allowHighlight ? lang : null,
      style: style,
      preview: preview,
    );
  }
}

class ReplyCodeBlock extends StatefulWidget {
  const ReplyCodeBlock({
    super.key,
    required this.source,
    required this.language,
    this.highlight,
    this.style,
    this.preview = false,
  });
  final String source, language;
  final String? highlight;
  final TextStyle? style;
  final bool preview;
  @override
  State<ReplyCodeBlock> createState() => _ReplyCodeBlockState();
}

class _ReplyCodeBlockState extends State<ReplyCodeBlock> {
  late List<CodeSyntaxToken> _tokens;
  void _highlight() {
    final lang = widget.highlight;
    _tokens = lang == null ? const [] : highlightCode(widget.source, lang);
  }

  @override
  void initState() {
    super.initState();
    _highlight();
  }

  @override
  void didUpdateWidget(ReplyCodeBlock oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.highlight != widget.highlight ||
        oldWidget.source != widget.source) {
      _highlight();
    }
  }

  @override
  Widget build(BuildContext context) {
    final source = widget.source,
        language = widget.language,
        preview = widget.preview,
        style = widget.style;
    final spans = <InlineSpan>[];
    var at = 0;
    for (final token in _tokens) {
      if (token.start > at) {
        spans.add(TextSpan(text: source.substring(at, token.start)));
      }
      spans.add(
        TextSpan(
          text: source.substring(token.start, token.end),
          style: TextStyle(
            color: codeScopeColor(token.scope, Theme.of(context).brightness),
          ),
        ),
      );
      at = token.end;
    }
    if (at < source.length) spans.add(TextSpan(text: source.substring(at)));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                language.isEmpty ? context.tr('代码') : language,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
            if (preview)
              IconButton(
                tooltip: context.tr('网页预览'),
                icon: const Icon(Icons.web_asset_outlined, size: 20),
                onPressed: () => openReplyPreview(context, source),
              ),
            IconButton(
              tooltip: context.tr('复制代码'),
              icon: const Icon(Icons.copy_outlined, size: 18),
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: source));
                if (context.mounted) {
                  AppToast.showSuccess(context, context.tr('已复制'));
                }
              },
            ),
          ],
        ),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
          child: SelectableText.rich(TextSpan(style: style, children: spans)),
        ),
      ],
    );
  }
}
