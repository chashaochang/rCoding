import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/rename_session_dialog.dart';

void main() {
  testWidgets('三点菜单关闭后打开重命名弹窗不会触发生命周期异常', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => PopupMenuButton<String>(
              onSelected: (_) {
                unawaited(
                  showDialog<String?>(
                    context: context,
                    builder: (context) => const RenameSessionDialog(
                      initialName: '旧名称',
                      canClearName: true,
                    ),
                  ),
                );
              },
              itemBuilder: (context) => const [
                PopupMenuItem(value: 'rename', child: Text('重命名')),
              ],
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.byType(PopupMenuButton<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('重命名'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
  });
}
