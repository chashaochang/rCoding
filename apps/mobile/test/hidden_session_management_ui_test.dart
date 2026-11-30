import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/hidden_session_management_controls.dart';

void main() {
  testWidgets('隐藏任务选择图标不增加复选框列', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Row(
            children: [
              HiddenSessionSelectionIndicator(selected: false, enabled: true),
              HiddenSessionSelectionIndicator(selected: true, enabled: true),
              HiddenSessionSelectionIndicator(selected: false, enabled: false),
            ],
          ),
        ),
      ),
    );

    expect(find.byType(Checkbox), findsNothing);
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    expect(find.byIcon(Icons.circle_outlined), findsOneWidget);
    expect(find.byIcon(Icons.block_rounded), findsOneWidget);
  });

  testWidgets('底部批量删除操作显示数量且无选择时禁用', (tester) async {
    var deleteCalls = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: HiddenSessionBatchDeleteBar(
            selectedCount: 0,
            deleting: false,
            onDelete: () => deleteCalls += 1,
          ),
        ),
      ),
    );

    expect(find.text('删除 0 项'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.delete_outline_rounded));
    expect(deleteCalls, 0);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: HiddenSessionBatchDeleteBar(
            selectedCount: 2,
            deleting: false,
            onDelete: () => deleteCalls += 1,
          ),
        ),
      ),
    );
    await tester.tap(find.text('删除 2 项'));
    expect(deleteCalls, 1);
  });

  test('SessionsScreen 保留隐藏任务管理和整行多选', () {
    final source = File('lib/screens/sessions_screen.dart').readAsStringSync();

    expect(source, contains('bool _hiddenSessionManagementMode = false;'));
    expect(source, contains('Set<String> _selectedHiddenSessionIds'));
    expect(source, contains('void _enterHiddenSessionManagement('));
    expect(source, contains('onTap: _hiddenSessionManagementMode'));
    expect(source, contains('canBatchDeleteHiddenSession(session)'));
    expect(source, contains('void _toggleAllHiddenSessions('));
    expect(source, contains('HiddenSessionBatchDeleteBar('));
    expect(source, contains('_HiddenSessionSectionHeader('));
    expect(source, contains('_hiddenSessionsExpanded = true'));
    expect(source, contains('result.failures.keys.toSet()'));
    expect(source, contains('duration: AppMotion.resolve('));
  });
}
