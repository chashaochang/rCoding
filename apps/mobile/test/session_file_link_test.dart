import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';

void main() {
  test('会话文件链接解析 Gateway 响应', () {
    final file = SessionFileLinkModel.fromJson({
      'relativePath': 'lib/main.dart',
      'displayName': 'main.dart',
      'size': 128,
      'modifiedAt': '2026-07-26T08:00:00.000Z',
      'line': 18,
      'column': 4,
    });

    expect(file.relativePath, 'lib/main.dart');
    expect(file.displayName, 'main.dart');
    expect(file.size, 128);
    expect(file.line, 18);
    expect(file.column, 4);
  });

  test('App 只把本地路径识别为会话文件链接', () {
    expect(
      isSessionLocalFileHref('/Users/demo/project/lib/main.dart:12'),
      true,
    );
    expect(isSessionLocalFileHref(r'C:\work\project\lib\main.dart:12'), true);
    expect(
      isSessionLocalFileHref('file:///Users/demo/project/README.md'),
      true,
    );
    expect(isSessionLocalFileHref('lib/main.dart#L8'), true);
    expect(isSessionLocalFileHref('README.md:12'), true);
    expect(isSessionLocalFileHref('https://example.com/file.dart'), false);
    expect(isSessionLocalFileHref('mailto:hello@example.com'), false);
  });
}
