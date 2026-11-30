import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/approval_rule.dart';
import 'package:remote_vibecoding_mobile/widgets/approval_rule_console_widgets.dart';

void main() {
  const rule = ApprovalRuleModel(
    id: 'rule-1',
    workspacePath: '/data/remote_vibecoding_app',
    requestMethod: 'item/commandExecution/requestApproval',
    createdAt: '2026-05-24T08:00:00Z',
    commandPreview: 'flutter analyze',
  );

  testWidgets('rule row keeps destructive action hidden until expanded', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ApprovalRuleConsoleCard(
            rule: rule,
            workspaceLabel: 'remote_vibecoding_app',
            createdAtLabel: '2026-05-24 16:00',
            expanded: false,
            deleting: false,
            onToggleExpanded: () {},
            onDelete: () {},
          ),
        ),
      ),
    );

    expect(find.text('命令执行授权'), findsOneWidget);
    expect(find.text('flutter analyze'), findsOneWidget);
    expect(find.text('remote_vibecoding_app'), findsOneWidget);
    expect(find.text('同项目 + 同类型请求'), findsOneWidget);
    expect(find.text('删除规则'), findsNothing);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ApprovalRuleConsoleCard(
            rule: rule,
            workspaceLabel: 'remote_vibecoding_app',
            createdAtLabel: '2026-05-24 16:00',
            expanded: true,
            deleting: false,
            onToggleExpanded: () {},
            onDelete: () {},
          ),
        ),
      ),
    );

    expect(find.text('匹配范围'), findsOneWidget);
    expect(find.text('删除规则'), findsOneWidget);
  });

  testWidgets('empty state explains how rules appear', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(home: Scaffold(body: ApprovalRulesEmptyPanel())),
    );

    expect(find.text('还没有自动授权规则'), findsOneWidget);
    expect(find.textContaining('总是允许'), findsOneWidget);
  });
}
