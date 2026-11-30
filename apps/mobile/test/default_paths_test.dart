import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/constants/default_paths.dart';

void main() {
  test('默认工作区使用 Docker 默认映射目录', () {
    expect(defaultWorkspacePath, '/data');
  });
}
