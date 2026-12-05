import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/rename_session_dialog.dart';

void main() {
  testWidgets('重命名弹窗保存时返回去除首尾空白的新名称', (tester) async {
    String? result;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () async {
              result = await showDialog<String?>(
                context: context,
                builder: (context) => const RenameSessionDialog(
                  initialName: '旧名称',
                  canClearName: false,
                ),
              );
            },
            child: const Text('重命名'),
          ),
        ),
      ),
    );

    await tester.tap(find.text('重命名'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '  新名称  ');
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();

    expect(result, '新名称');
    expect(tester.takeException(), isNull);
  });

  testWidgets('已有自定义名称时可以清除名称', (tester) async {
    String? result = '未完成';
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () async {
              result = await showDialog<String?>(
                context: context,
                builder: (context) => const RenameSessionDialog(
                  initialName: '旧名称',
                  canClearName: true,
                ),
              );
            },
            child: const Text('重命名'),
          ),
        ),
      ),
    );

    await tester.tap(find.text('重命名'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('清除名称'));
    await tester.pumpAndSettle();

    expect(result, '');
    expect(tester.takeException(), isNull);
  });
}
