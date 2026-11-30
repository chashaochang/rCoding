import 'package:markdown/markdown.dart' as md;

class ReplyAsteriskSyntax extends md.EmphasisSyntax {
  ReplyAsteriskSyntax() : super.asterisk();

  static final _wordBoundary = RegExp(
    r'[。，、！？；：…）】》」』”’]\*\*[\p{L}\p{N}]',
    unicode: true,
  );

  @override
  bool onMatch(md.InlineParser parser, Match match) {
    if (match.end - match.start != 2 ||
        match.start == 0 ||
        _wordBoundary.matchAsPrefix(parser.source, match.start - 1) == null) {
      return super.onMatch(parser, match);
    }
    // “。**下一句”既可能结束前一句加粗，也可能开启下一段加粗。
    // 只补上闭合资格，具体配对、嵌套和未闭合时保留原文仍由解析器决定。
    final node = md.Text('**');
    parser.pushDelimiter(_WordStrongRun(this, node));
    parser.addNode(node);
    return true;
  }
}

class _WordStrongRun implements md.DelimiterRun {
  _WordStrongRun(this.syntax, this.node);

  @override
  final md.EmphasisSyntax syntax;
  @override
  md.Text node;
  @override
  bool isActive = true;
  @override
  bool get canOpen => true;
  @override
  bool get canClose => true;
  @override
  bool get allowIntraWord => true;
  @override
  int get char => 0x2a;
  @override
  int get length => node.text.length;
  @override
  List<md.DelimiterTag> get tags => syntax.tags!;
}
