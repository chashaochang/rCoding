import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('App 入口只启动移动端壳层', () {
    final source = File('lib/main.dart').readAsStringSync();

    expect(source, contains('RemoteVibeCodingApp'));
    expect(source, isNot(contains('app_entry.dart')));
    expect(source, isNot(contains('TargetPlatform')));
    expect(source, isNot(contains('desktop')));
  });
}
