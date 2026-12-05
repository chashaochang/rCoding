import 'package:flutter_test/flutter_test.dart';
import 'package:markdown/markdown.dart' as md;
import 'package:remote_vibecoding_mobile/widgets/codex_file_citation_syntax.dart';

void main() {
  test('Codex 文件引用转换为链接节点', () {
    const source =
        '成品：:codex-file-citation{path="/Users/example/projects/demo/output/release-deck.pptx" purpose="output"}';
    final html = md.markdownToHtml(
      source,
      inlineSyntaxes: <md.InlineSyntax>[CodexFileCitationSyntax()],
      extensionSet: md.ExtensionSet.gitHubWeb,
    );

    expect(html, contains('release-deck.pptx</a>'));
  });

  test('非本地路径不会转换为文件引用链接', () {
    const source =
        ':codex-file-citation{path="https://example.com/archive.zip" purpose="output"}';
    final html = md.markdownToHtml(
      source,
      inlineSyntaxes: <md.InlineSyntax>[CodexFileCitationSyntax()],
      extensionSet: md.ExtensionSet.gitHubWeb,
    );

    expect(html, isNot(contains('<a href=')));
    expect(html, contains(':codex-file-citation'));
  });

  test('非法属性不会吞掉原始文本', () {
    const source = ':codex-file-citation{path=/tmp/archive.zip}';
    final html = md.markdownToHtml(
      source,
      inlineSyntaxes: <md.InlineSyntax>[CodexFileCitationSyntax()],
      extensionSet: md.ExtensionSet.gitHubWeb,
    );

    expect(html, isNot(contains('<a href=')));
    expect(html, contains(':codex-file-citation'));
  });
}
