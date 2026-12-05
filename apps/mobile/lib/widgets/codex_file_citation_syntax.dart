import 'dart:convert';

import 'package:markdown/markdown.dart' as md;

import '../models/session_file_link.dart';

/// 将 Codex 桌面端文件引用转换为移动端可点击的 Markdown 链接。
class CodexFileCitationSyntax extends md.InlineSyntax {
  CodexFileCitationSyntax() : super(_pattern, startCharacter: _colonCharacter);

  static const int _colonCharacter = 0x3A;
  static const int _maxPathLength = 4096;
  static const String _pattern = r':codex-file-citation\{([^}\r\n]{1,4096})\}';
  static final RegExp _attributePattern = RegExp(
    r'([A-Za-z][A-Za-z0-9_-]*)\s*=\s*"((?:\\.|[^"\\])*)"',
  );

  @override
  bool onMatch(md.InlineParser parser, Match match) {
    final attributes = _parseAttributes(match.group(1) ?? '');
    final filePath = attributes['path']?.trim() ?? '';
    if (filePath.isEmpty ||
        filePath.length > _maxPathLength ||
        filePath.contains('\u0000') ||
        !isSessionLocalFileHref(filePath)) {
      return _addLiteral(parser, match);
    }

    final displayName = _displayName(filePath);
    if (displayName.isEmpty) {
      return _addLiteral(parser, match);
    }

    parser.addNode(
      md.Element.text('a', displayName)..attributes['href'] = filePath,
    );
    return true;
  }

  static bool _addLiteral(md.InlineParser parser, Match match) {
    parser.addNode(md.Text(match.group(0) ?? ''));
    return true;
  }

  static Map<String, String> _parseAttributes(String source) {
    final attributes = <String, String>{};
    var parsedUntil = 0;
    for (final match in _attributePattern.allMatches(source)) {
      if (source.substring(parsedUntil, match.start).trim().isNotEmpty) {
        return const <String, String>{};
      }
      final value = _decodeAttribute(match.group(2) ?? '');
      if (value == null) {
        return const <String, String>{};
      }
      attributes[match.group(1)!] = value;
      parsedUntil = match.end;
    }
    if (source.substring(parsedUntil).trim().isNotEmpty) {
      return const <String, String>{};
    }
    return attributes;
  }

  static String? _decodeAttribute(String source) {
    try {
      final value = jsonDecode('"$source"');
      return value is String ? value : null;
    } on FormatException {
      return null;
    }
  }

  static String _displayName(String filePath) {
    final uri = Uri.tryParse(filePath);
    if (uri?.scheme.toLowerCase() == 'file' && uri!.pathSegments.isNotEmpty) {
      return uri.pathSegments.last;
    }
    final normalized = filePath.replaceAll('\\', '/');
    final segments = normalized.split('/').where((part) => part.isNotEmpty);
    return segments.isEmpty ? '' : segments.last;
  }
}
