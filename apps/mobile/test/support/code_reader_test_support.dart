import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// 后台 isolate 使用真实时钟，不能只推进组件测试的虚拟动画时钟。
Future<void> settleCodeReader(WidgetTester tester) async {
  for (var i = 0; i < 300; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pump();
    if (find
            .byType(CircularProgressIndicator, skipOffstage: false)
            .evaluate()
            .isEmpty &&
        find
            .byType(LinearProgressIndicator, skipOffstage: false)
            .evaluate()
            .isEmpty) {
      await tester.pumpAndSettle();
      return;
    }
  }
  fail('代码阅读器未在限时内完成后台解析');
}
