import 'package:flutter/material.dart';
import 'package:markdown/markdown.dart' as md;
import 'reply_color_names.dart';

Color? parseReplyColor(String? input) {
  final s = input?.trim().toLowerCase() ?? '';
  int? n = replyColorNames[s];
  if (RegExp(r'^#[a-f\d]{3}(?:[a-f\d]{3})?$').hasMatch(s)) {
    n = int.parse(
      s.length == 4
          ? s.substring(1).split('').map((v) => v + v).join()
          : s.substring(1),
      radix: 16,
    );
  }
  final m = RegExp(
    r'^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$',
  ).firstMatch(s);
  if (m != null) {
    final rgb = [for (var i = 1; i <= 3; i++) int.parse(m[i]!)];
    if (rgb.every((c) => c <= 255)) n = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
  }
  return n == null ? null : Color(0xff000000 | n);
}

double replyContrast(Color a, Color b) {
  final x = a.computeLuminance(), y = b.computeLuminance();
  return x > y ? (x + 0.05) / (y + 0.05) : (y + 0.05) / (x + 0.05);
}

Color readableReplyColor(Color fg, Color bg) {
  if (replyContrast(fg, bg) >= 4.5) return fg;
  final end = replyContrast(Colors.black, bg) > replyContrast(Colors.white, bg)
      ? Colors.black
      : Colors.white;
  for (var i = 1; i <= 32; i++) {
    final c = Color(Color.lerp(fg, end, i / 32)!.toARGB32());
    if (replyContrast(c, bg) >= 4.5) return c;
  }
  return end;
}

class ReplyStyleSyntax extends md.InlineSyntax {
  ReplyStyleSyntax()
    : super(
        r'</?(?:span|font|mark|strong|b|em|i|del|s|u)\b[^<>\n]{0,240}>',
        startCharacter: 60,
        caseSensitive: false,
      );
  @override
  bool onMatch(md.InlineParser parser, Match match) {
    parser.addNode(md.Element.text('rc-style-marker', match[0]!));
    return true;
  }
}

typedef ReplyDecoration = ({
  String tag,
  bool close,
  Color? fg,
  Color? bg,
  bool bold,
});
ReplyDecoration? parseReplyDecoration(String raw) {
  final m = RegExp(
    r'^<(/?)([a-z]+)([^<>]*)>$',
    caseSensitive: false,
  ).firstMatch(raw);
  if (m == null) return null;
  final tag = m[2]!.toLowerCase(), close = m[1] == '/', attrs = m[3]!.trim();
  if (!{
    'span',
    'font',
    'mark',
    'strong',
    'b',
    'em',
    'i',
    'del',
    's',
    'u',
  }.contains(tag)) {
    return null;
  }
  Color? fg, bg;
  var bold = tag == 'b' || tag == 'strong';
  if (attrs.isNotEmpty) {
    if (close || !{'span', 'font', 'mark'}.contains(tag)) return null;
    final a = RegExp(
      r'''^(style|color)\s*=\s*(?:"([^"]*)"|'([^']*)')$''',
      caseSensitive: false,
    ).firstMatch(attrs);
    if (a == null) return null;
    final value = a[2] ?? a[3]!;
    if (a[1]!.toLowerCase() == 'color' && tag == 'font') {
      fg = parseReplyColor(value);
    } else if (a[1]!.toLowerCase() == 'style') {
      for (final d in value.split(';')) {
        final pair = d.split(':');
        if (pair.length != 2) continue;
        final v = pair[1].trim().toLowerCase();
        switch (pair[0].trim().toLowerCase()) {
          case 'color':
            fg = parseReplyColor(v);
          case 'background':
          case 'background-color':
            bg = parseReplyColor(v);
          case 'font-weight':
            if (RegExp(r'^(bold|[6-9]00)$').hasMatch(v)) bold = true;
        }
      }
    } else {
      return null;
    }
  }
  return (tag: tag, close: close, fg: fg, bg: bg, bold: bold);
}
