import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/rename_session_dialog.dart';

void main() {
  testWidgets('重命名弹窗退场期间不会提前销毁输入控制器', (tester) async {
    Future<void> openDialog(BuildContext context) async {
      await showDialog<String?>(
        context: context,
        builder: (context) =>
            const RenameSessionDialog(initialName: '旧名称', canClearName: true),
      );
    }

    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => openDialog(context),
            child: const Text('重命名'),
          ),
        ),
      ),
    );

    await tester.tap(find.text('重命名'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('保存'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(tester.takeException(), isNull);
  });
}
