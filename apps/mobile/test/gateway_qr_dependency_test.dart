import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('iPhone Gateway 扫码使用已修复相机帧处理的 flutter_zxing', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();

    expect(pubspec, contains('flutter_zxing: 3.0.1'));
  });
}
