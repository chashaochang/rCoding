import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/code_read_document.dart';

void main() {
  test('常用语言选择正确且高亮不会改写原文', () {
    final samples = {
      'main.js': 'const x = "hello";',
      'main.ts': 'const x: number = 1;',
      'main.py': 'def hello():\n    return "world"',
      'a.json': '{"key": true}',
      'a.yaml': 'key: true',
      'a.html': '<p class="message">hello</p>',
      'a.css': 'body { color: red; }',
      'a.sh': 'echo "hello"',
      'a.java': 'public class Hello {}',
      'a.kt': 'fun main() { println("hi") }',
      'a.swift': 'let x = "hi"',
      'a.rs': 'fn main() {}',
      'a.go': 'package main',
      'a.cpp': 'int main() { return 0; }',
      'a.cs': 'public class Hello {}',
      'a.sql': 'SELECT * FROM users;',
      'a.md': '# Title',
    };
    for (final sample in samples.entries) {
      final doc = parseCodeReadDocument(
        CodeReadRequest(content: sample.value, path: sample.key),
      );
      expect(doc.tokens, isNotEmpty, reason: sample.key);
      for (final token in doc.tokens) {
        expect(token.start, greaterThanOrEqualTo(0));
        expect(token.end, lessThanOrEqualTo(sample.value.length));
      }
    }
  });

  test('代码按语言高亮且分页可无损重组原文', () {
    const source = '// 中文注释\r\nvoid main() {\r\n  print("你好");\r\n}\r\n';
    final doc = parseCodeReadDocument(
      const CodeReadRequest(content: source, path: 'lib/main.dart'),
    );
    expect(doc.language, 'dart');
    expect(doc.tokens, isNotEmpty);
    expect(
      doc.pages.map((p) => source.substring(p.start, p.end)).join(),
      source,
    );
    expect(doc.rows(0).first.newLine, 1);
    expect(doc.rows(0)[2].newLine, 3);
  });

  test('大文件按200行或16Ki分段，未知类型保留纯文本', () {
    final source = List.generate(12003, (i) => 'line $i\n').join();
    final doc = parseCodeReadDocument(
      CodeReadRequest(content: source, path: 'unknown.custom'),
    );
    expect(doc.tokens, isEmpty);
    expect(doc.pages.length, greaterThan(60));
    for (var i = 0; i < doc.pages.length; i++) {
      final page = doc.pages[i];
      expect(page.end - page.start, lessThanOrEqualTo(codePageMaxCharacters));
      expect(doc.rows(i).length, lessThanOrEqualTo(codePageMaxLines));
    }
    expect(
      doc.pages.map((p) => source.substring(p.start, p.end)).join(),
      source,
    );
    expect(doc.rows(1).first.newLine, 201);
  });

  test('超长单行跨页保留行号且不切断Unicode或CRLF', () {
    final source =
        '${'a' * (codePageMaxCharacters - 1)}😀${'中' * 33000}\r\nend';
    final doc = parseCodeReadDocument(
      CodeReadRequest(content: source, path: 'large.dart'),
    );
    expect(doc.tokens, isEmpty);
    expect(
      doc.pages.map((p) => source.substring(p.start, p.end)).join(),
      source,
    );
    expect(doc.rows(1).first.newLine, 1);
    expect(doc.pages[1].continued, isTrue);
    for (final page in doc.pages.skip(1)) {
      final start = source.codeUnitAt(page.start);
      expect(start >= 0xdc00 && start <= 0xdfff, isFalse);
      expect(source.substring(page.start - 1, page.start + 1), isNot('\r\n'));
    }
    expect(doc.rows(doc.pages.length - 1).last.newLine, 2);
  });

  test('差异hunk正确区分新增删除上下文与文件头', () {
    const diff =
        '--- a/a.dart\n+++ b/a.dart\n@@ -10,2 +20,3 @@\n old\n-gone\n+new\n+added\n\\ No newline at end of file';
    final doc = parseCodeReadDocument(
      const CodeReadRequest(content: diff, path: 'a.dart', isDiff: true),
    );
    final rows = doc.rows(0);
    expect(rows[0].oldLine, isNull);
    expect(rows[1].newLine, isNull);
    expect(rows[3].oldLine, 10);
    expect(rows[3].newLine, 20);
    expect(rows[4].kind, CodeLineKind.removed);
    expect(rows[4].oldLine, 11);
    expect(rows[4].newLine, isNull);
    expect(rows[5].newLine, 21);
    expect(rows[6].newLine, 22);
    expect(rows[7].newLine, isNull);
  });

  test('新增文件0行hunk与跨页+++代码行不误判文件头', () {
    final diff =
        '@@ -0,0 +1,401 @@\n${List.filled(401, '+++count;').join('\n')}';
    final doc = parseCodeReadDocument(
      CodeReadRequest(content: diff, path: 'a.js', isDiff: true),
    );
    expect(doc.rows(0)[1].newLine, 1);
    expect(doc.rows(1).first.newLine, 200);
    expect(doc.rows(2).last.newLine, 401);
    expect(doc.rows(2).last.kind, CodeLineKind.added);
  });

  test('空文件与二进制文件可识别', () {
    final empty = parseCodeReadDocument(
      const CodeReadRequest(content: '', path: 'empty'),
    );
    expect(empty.pages, isEmpty);
    final binary = parseCodeReadDocument(
      const CodeReadRequest(content: 'a\u0000b', path: 'binary'),
    );
    expect(binary.isBinary, isTrue);
    expect(binary.pages, isEmpty);
  });
}
