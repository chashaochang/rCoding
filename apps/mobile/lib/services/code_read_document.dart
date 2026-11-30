import 'code_syntax_highlighter.dart';

const codePageMaxLines = 200;
const codePageMaxCharacters = 16 * 1024;
const codeHighlightMaxCharacters = 128 * 1024;

enum CodeLineKind { plain, added, removed, hunk, metadata }

class CodeReadRequest {
  const CodeReadRequest({
    required this.content,
    required this.path,
    this.isDiff = false,
    this.highlight = true,
  });

  final String content;
  final String path;
  final bool isDiff;
  final bool highlight;
}

class CodeReadPage {
  const CodeReadPage({
    required this.start,
    required this.end,
    required this.lineStart,
    required this.oldLine,
    required this.newLine,
    required this.inHunk,
    required this.continued,
    required this.continuedKind,
  });

  final int start;
  final int end;
  final int lineStart;
  final int oldLine;
  final int newLine;
  final bool inHunk;
  final bool continued;
  final CodeLineKind continuedKind;
}

class CodeReadRow {
  const CodeReadRow({
    required this.start,
    required this.end,
    required this.kind,
    this.oldLine,
    this.newLine,
  });

  final int start;
  final int end;
  final int? oldLine;
  final int? newLine;
  final CodeLineKind kind;
}

class CodeReadDocument {
  const CodeReadDocument({
    required this.content,
    required this.isDiff,
    required this.pages,
    required this.tokens,
    required this.language,
    required this.isBinary,
  });

  final String content;
  final bool isDiff;
  final List<CodeReadPage> pages;
  final List<CodeSyntaxToken> tokens;
  final String? language;
  final bool isBinary;

  List<CodeReadRow> rows(int pageIndex) {
    final page = pages[pageIndex];
    final cursor = _LineCursor(
      line: page.lineStart,
      oldLine: page.oldLine,
      newLine: page.newLine,
      inHunk: page.inHunk,
      continued: page.continued,
      kind: page.continuedKind,
    );
    return _readPageRows(content, page.start, page.end, isDiff, cursor);
  }
}

/// 仅保存页索引，不能为大文件的每一行持有 Widget 或完整 token 树。
CodeReadDocument parseCodeReadDocument(CodeReadRequest request) {
  final source = request.content;
  final language = request.isDiff ? null : codeLanguageForPath(request.path);
  final binary = source.contains('\u0000');
  final pages = <CodeReadPage>[];
  final cursor = _LineCursor();
  var start = 0;
  var longestLine = 0;
  var currentLineLength = 0;
  while (!binary && start < source.length) {
    var end = start;
    var lines = 0;
    final limit = (start + codePageMaxCharacters).clamp(0, source.length);
    final window = source.substring(start, limit);
    while (end < limit && lines < codePageMaxLines) {
      final newline = window.indexOf('\n', end - start);
      final lineEnd = newline < 0 ? source.length : start + newline + 1;
      // 优先在完整行之间分页，仅超长单行才跨页继续。
      if (lineEnd > limit && end > start) break;
      end = lineEnd.clamp(0, limit);
      lines++;
    }
    if (end < source.length && end > start) {
      final last = source.codeUnitAt(end - 1);
      final next = source.codeUnitAt(end);
      if ((last >= 0xd800 &&
              last <= 0xdbff &&
              next >= 0xdc00 &&
              next <= 0xdfff) ||
          (last == 13 && next == 10)) {
        end--;
      }
    }
    pages.add(
      CodeReadPage(
        start: start,
        end: end,
        lineStart: cursor.line,
        oldLine: cursor.oldLine,
        newLine: cursor.newLine,
        inHunk: cursor.inHunk,
        continued: cursor.continued,
        continuedKind: cursor.kind,
      ),
    );
    final rows = _readPageRows(source, start, end, request.isDiff, cursor);
    for (final row in rows) {
      currentLineLength += row.end - row.start;
      if (currentLineLength > longestLine) longestLine = currentLineLength;
      if (source.codeUnitAt(row.end - 1) == 10) currentLineLength = 0;
    }
    start = end;
  }
  final canHighlight =
      request.highlight &&
      !binary &&
      language != null &&
      source.length <= codeHighlightMaxCharacters &&
      cursor.line <= 5000 &&
      longestLine <= 4096;
  return CodeReadDocument(
    content: source,
    isDiff: request.isDiff,
    pages: pages,
    tokens: canHighlight ? highlightCode(source, language) : const [],
    language: language,
    isBinary: binary,
  );
}

final _hunkPattern = RegExp(r'^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@');

class _LineCursor {
  _LineCursor({
    this.line = 1,
    this.oldLine = 0,
    this.newLine = 0,
    this.inHunk = false,
    this.continued = false,
    this.kind = CodeLineKind.plain,
  });
  int line;
  int oldLine;
  int newLine;
  bool inHunk;
  bool continued;
  CodeLineKind kind;
}

List<CodeReadRow> _readPageRows(
  String source,
  int start,
  int end,
  bool isDiff,
  _LineCursor cursor,
) {
  final rows = <CodeReadRow>[];
  final window = source.substring(start, end);
  var position = start;
  while (position < end) {
    final newline = window.indexOf('\n', position - start);
    final rowEnd = newline >= 0 ? start + newline + 1 : end;
    final value = source.substring(position, rowEnd);
    if (!cursor.continued) {
      cursor.kind = CodeLineKind.plain;
      if (isDiff) {
        final hunk = _hunkPattern.firstMatch(value);
        if (hunk != null) {
          cursor.oldLine = int.parse(hunk[1]!);
          cursor.newLine = int.parse(hunk[2]!);
          cursor.inHunk = true;
          cursor.kind = CodeLineKind.hunk;
        } else if (value.startsWith('diff --git ')) {
          cursor.inHunk = false;
          cursor.kind = CodeLineKind.metadata;
        } else if (cursor.inHunk && value.startsWith('+')) {
          cursor.kind = CodeLineKind.added;
        } else if (cursor.inHunk && value.startsWith('-')) {
          cursor.kind = CodeLineKind.removed;
        } else if (!cursor.inHunk || !value.startsWith(' ')) {
          cursor.kind = CodeLineKind.metadata;
        }
      }
    }
    final kind = cursor.kind;
    rows.add(
      CodeReadRow(
        start: position,
        end: rowEnd,
        kind: kind,
        oldLine:
            isDiff &&
                (kind == CodeLineKind.removed || kind == CodeLineKind.plain)
            ? cursor.oldLine
            : null,
        newLine: !isDiff
            ? cursor.line
            : kind == CodeLineKind.added || kind == CodeLineKind.plain
            ? cursor.newLine
            : null,
      ),
    );
    final complete = value.endsWith('\n') || rowEnd == source.length;
    if (complete) {
      if (kind == CodeLineKind.removed || kind == CodeLineKind.plain) {
        cursor.oldLine++;
      }
      if (kind == CodeLineKind.added || kind == CodeLineKind.plain) {
        cursor.newLine++;
      }
      cursor.line++;
    }
    cursor.continued = !complete;
    position = rowEnd;
  }
  return rows;
}
