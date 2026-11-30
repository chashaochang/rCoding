import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_memory_mode_sheet.dart';

void main() {
  testWidgets('会话记忆设置返回用户选择', (tester) async {
    bool? result;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                result = await showSessionMemoryModeSheet(
                  context: context,
                  enabled: false,
                );
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('session-memory-mode-switch')));
    await tester.tap(find.byKey(const ValueKey('apply-session-memory-mode')));
    await tester.pumpAndSettle();

    expect(result, true);
  });
}
