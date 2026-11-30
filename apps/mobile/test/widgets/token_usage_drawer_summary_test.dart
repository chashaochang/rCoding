import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_drawer_summary.dart';

void main() {
  testWidgets('侧滑栏摘要显示今日 Token 并响应点击', (tester) async {
    var tapped = false;
    final data = TokenUsageDashboardModel.fromJson({
      'period': 'today',
      'totalTokens': 128600,
      'comparisonPercent': 12,
      'breakdown': <String, dynamic>{},
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TokenUsageDrawerSummary(
            data: data,
            loading: false,
            onTap: () => tapped = true,
          ),
        ),
      ),
    );

    expect(find.text('今日 Token'), findsOneWidget);
    expect(find.text('129K'), findsOneWidget);
    await tester.tap(find.byType(TokenUsageDrawerSummary));
    expect(tapped, isTrue);
  });
}
