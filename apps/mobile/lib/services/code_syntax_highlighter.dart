import 'package:re_highlight/re_highlight.dart';
import 'package:re_highlight/languages/bash.dart';
import 'package:re_highlight/languages/cpp.dart';
import 'package:re_highlight/languages/csharp.dart';
import 'package:re_highlight/languages/css.dart';
import 'package:re_highlight/languages/dart.dart';
import 'package:re_highlight/languages/go.dart';
import 'package:re_highlight/languages/java.dart';
import 'package:re_highlight/languages/javascript.dart';
import 'package:re_highlight/languages/json.dart';
import 'package:re_highlight/languages/kotlin.dart';
import 'package:re_highlight/languages/markdown.dart';
import 'package:re_highlight/languages/python.dart';
import 'package:re_highlight/languages/rust.dart';
import 'package:re_highlight/languages/sql.dart';
import 'package:re_highlight/languages/swift.dart';
import 'package:re_highlight/languages/typescript.dart';
import 'package:re_highlight/languages/xml.dart';
import 'package:re_highlight/languages/yaml.dart';

class CodeSyntaxToken {
  const CodeSyntaxToken(this.start, this.end, this.scope);

  final int start;
  final int end;
  final String scope;
}

String? codeLanguageForPath(String path) {
  final name = path.replaceAll('\\', '/').split('/').last.toLowerCase();
  return switch (name.split('.').last) {
    'dart' => 'dart',
    'js' || 'jsx' || 'mjs' || 'cjs' => 'javascript',
    'ts' || 'tsx' || 'mts' || 'cts' => 'typescript',
    'py' || 'pyw' => 'python',
    'json' || 'jsonc' => 'json',
    'yaml' || 'yml' => 'yaml',
    'html' || 'htm' || 'xml' || 'svg' || 'vue' => 'xml',
    'css' => 'css',
    'sh' || 'bash' || 'zsh' => 'bash',
    'java' => 'java',
    'kt' || 'kts' => 'kotlin',
    'swift' => 'swift',
    'rs' => 'rust',
    'go' => 'go',
    'c' || 'h' || 'cc' || 'cpp' || 'hpp' => 'cpp',
    'cs' => 'csharp',
    'sql' => 'sql',
    'md' || 'markdown' => 'markdown',
    _ => null,
  };
}

List<CodeSyntaxToken> highlightCode(String source, String language) {
  // 只注册当前语言及嵌入语言，不启动全语言自动识别。
  final mode = switch (language) {
    'dart' => langDart,
    'javascript' => langJavascript,
    'typescript' => langTypescript,
    'python' => langPython,
    'json' => langJson,
    'yaml' => langYaml,
    'xml' => langXml,
    'css' => langCss,
    'bash' => langBash,
    'java' => langJava,
    'kotlin' => langKotlin,
    'swift' => langSwift,
    'rust' => langRust,
    'go' => langGo,
    'cpp' => langCpp,
    'csharp' => langCsharp,
    'sql' => langSql,
    'markdown' => langMarkdown,
    _ => null,
  };
  if (mode == null) return const [];
  try {
    final engine = Highlight()..registerLanguage(language, mode);
    if (language == 'javascript' || language == 'typescript') {
      engine.registerLanguage('xml', langXml);
    }
    if (language == 'xml') {
      engine.registerLanguage('javascript', langJavascript);
      engine.registerLanguage('css', langCss);
    }
    final renderer = _OffsetRenderer(source);
    engine.highlight(code: source, language: language).render(renderer);
    // 第三方语法异常不得丢字或错位；无法完整对应原文时退回纯文本。
    return renderer.valid && renderer.offset == source.length
        ? renderer.tokens
        : const [];
  } catch (_) {
    return const [];
  }
}

class _OffsetRenderer implements HighlightRenderer {
  _OffsetRenderer(this.source);

  final String source;
  final tokens = <CodeSyntaxToken>[];
  final _scopes = <String?>[];
  int offset = 0;
  bool valid = true;

  @override
  void addText(String text) {
    if (!source.startsWith(text, offset)) valid = false;
    final scope = _scopes.lastOrNull;
    if (scope != null && text.isNotEmpty) {
      tokens.add(CodeSyntaxToken(offset, offset + text.length, scope));
    }
    offset += text.length;
  }

  @override
  void openNode(DataNode node) => _scopes.add(node.scope ?? _scopes.lastOrNull);

  @override
  void closeNode(DataNode node) => _scopes.removeLast();
}
